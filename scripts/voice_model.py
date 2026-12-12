"""Fit a small residual adapter on top of the frozen Whisper audio encoder."""

import hashlib
import importlib
import random
import re
import unicodedata

import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
import numpy as np
from huggingface_hub import snapshot_download
from mlx_whisper.audio import N_FRAMES, N_SAMPLES, log_mel_spectrogram, pad_or_trim
from mlx_whisper.load_models import load_model
from mlx_whisper.tokenizer import get_tokenizer
from mlx_whisper.transcribe import ModelHolder

BASE = "mlx-community/whisper-small-mlx"
BASE_REVISION = "45f3915923c7a79a5a5b5a7d909d39aeb0e5630e"
RATE = 16000
ADAPTER_VERSION = 2
# Keep training and inference on the same model instance. The server serializes both operations.
transcribe = importlib.import_module("mlx_whisper.transcribe").transcribe


def score_words(text):
    text = unicodedata.normalize("NFC", text).casefold()
    return re.findall(r"[^\W_]+", text, flags=re.UNICODE)


def word_errors(reference, hypothesis):
    previous = list(range(len(hypothesis) + 1))
    for i, word in enumerate(reference, 1):
        row = [i]
        for j, guessed in enumerate(hypothesis, 1):
            row.append(min(row[-1] + 1, previous[j] + 1, previous[j - 1] + (word != guessed)))
        previous = row
    return previous[-1]


class AudioAdapter(nn.Module):
    def __init__(self, width):
        super().__init__()
        self.down = nn.Linear(width, 64, bias=False)
        self.up = nn.Linear(64, width, bias=False)
        self.up.weight = mx.zeros_like(self.up.weight)

    def __call__(self, encoded):
        adjustment = self.up(nn.gelu(self.down(encoded.astype(mx.float32))))
        return encoded + (0.25 * adjustment).astype(encoded.dtype)


def portable_adapter(path):
    weights = mx.load(str(path))
    payload = bytearray(b"FLUIV002")
    for name, shape in (("down.weight", (64, 768)), ("up.weight", (768, 64))):
        matrix = np.asarray(weights[name], dtype="<f4")
        if matrix.shape != shape or not np.isfinite(matrix).all() or np.max(np.abs(matrix)) >= 100:
            raise ValueError("Pesos de voz incompatíveis.")
        payload.extend(matrix.tobytes())
    return bytes(payload) + hashlib.sha256(payload).digest()


class AdaptedEncoder(nn.Module):
    def __init__(self, encoder):
        super().__init__()
        self.original = encoder
        self.adapter = None

    def __call__(self, mel):
        encoded = self.original(mel)
        return encoded if self.adapter is None else self.adapter(encoded)


class VoiceModel:
    def __init__(self):
        repo = snapshot_download(
            repo_id=BASE, revision=BASE_REVISION,
            allow_patterns=["config.json", "weights.npz"],
        )
        self.model = load_model(repo, dtype=mx.float16)
        self.model.freeze()
        self.model.encoder = AdaptedEncoder(self.model.encoder)
        self.tokenizer = get_tokenizer(True, num_languages=self.model.num_languages, language="pt", task="transcribe")
        ModelHolder.model = self.model
        ModelHolder.model_path = repo
        self.model_path = repo

    def load_adapter(self, path):
        adapter = AudioAdapter(self.model.dims.n_audio_state)
        adapter.load_weights(str(path), strict=True)
        return adapter

    def recognize(self, audio, adapter=None):
        self.model.encoder.adapter = adapter
        try:
            return transcribe(
                audio, path_or_hf_repo=self.model_path, language="pt", task="transcribe",
                temperature=0, word_timestamps=True, condition_on_previous_text=False, verbose=None,
            )
        finally:
            self.model.encoder.adapter = None

    def train(self, training, validation, progress, epochs=3):
        mx.random.seed(17)
        adapter = AudioAdapter(self.model.dims.n_audio_state)
        optimizer = optim.Adam(learning_rate=0.002)
        prefix = list(self.tokenizer.sot_sequence)
        order = list(range(len(training)))
        sampler = random.Random(17)
        def loss(encoded, tokens, labels):
            logits = self.model.logits(tokens, adapter(encoded))
            return nn.losses.cross_entropy(logits[:, len(prefix) - 1:], labels, reduction="mean")

        step = nn.value_and_grad(adapter, loss)
        # Cache up to 40 frozen encoder outputs (about 88 MiB in fp16).
        cache = {}
        for epoch in range(epochs):
            sampler.shuffle(order)
            for index, sample_index in enumerate(order):
                audio, text = training[sample_index]
                encoded = cache.get(sample_index)
                if encoded is None:
                    mel = log_mel_spectrogram(audio, n_mels=self.model.dims.n_mels, padding=N_SAMPLES)
                    mel = pad_or_trim(mel, N_FRAMES, axis=-2)[None].astype(mx.float16)
                    encoded = self.model.embed_audio(mel)
                    mx.eval(encoded)
                    if len(cache) < 40:
                        cache[sample_index] = encoded
                finish = min(1500, round(len(audio) / RATE / 0.02))
                target = [
                    self.tokenizer.timestamp_begin, *self.tokenizer.encode(" " + text.strip()),
                    self.tokenizer.timestamp_begin + finish, self.tokenizer.eot,
                ]
                if len(prefix) + len(target) - 1 > self.model.dims.n_text_ctx:
                    raise ValueError("Uma legenda é longa demais. Divida a fala em trechos menores.")
                tokens = mx.array([prefix + target[:-1]])
                labels = mx.array([target])
                value, gradients = step(encoded, tokens, labels)
                gradients, _ = optim.clip_grad_norm(gradients, 1.0)
                optimizer.update(adapter, gradients)
                mx.eval(value, adapter.parameters(), optimizer.state)
                if not np.isfinite(value.item()):
                    raise RuntimeError("O treino produziu valores inválidos.")
                progress(f"Treino {epoch + 1}/{epochs} · trecho {index + 1}/{len(order)}")

        base_errors = adapted_errors = word_count = 0
        for index, (audio, text) in enumerate(validation):
            progress(f"Avaliando trechos reservados · {index + 1}/{len(validation)}")
            reference = score_words(text)
            base_errors += word_errors(reference, score_words(self.recognize(audio)["text"]))
            adapted_errors += word_errors(reference, score_words(self.recognize(audio, adapter)["text"]))
            word_count += len(reference)
        return adapter, {
            "base_errors": base_errors, "adapted_errors": adapted_errors,
            "words": word_count, "test_samples": len(validation), "train_samples": len(training),
            "improved": adapted_errors < base_errors,
        }


def as_chunks(result, samples):
    """Supply the format already used by the editor's caption timing code."""
    duration = samples / RATE
    chunks = []
    for segment in result["segments"]:
        words = segment.get("words") or [{
            "word": segment["text"], "start": segment["start"], "end": segment["end"],
        }]
        for word in words:
            start = max(0, float(word["start"]))
            end = min(duration, float(word["end"]))
            if start < duration and word["word"].strip():
                chunks.append({"text": word["word"], "timestamp": [start, max(start, end)]})
    return {"text": result["text"], "chunks": chunks}
