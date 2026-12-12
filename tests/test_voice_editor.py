"""Run with PYTHONPATH=scripts .venv-voice/bin/python -m unittest discover -s tests."""

import sqlite3
import tempfile
import unittest
from pathlib import Path

from voice_editor import RATE, VoiceEditor, caption_rows, split_samples
from voice_model import word_errors


class VoiceTests(unittest.TestCase):
    def test_single_recording(self):
        rows = [(i, "a", f"fala {i}", RATE * 2, i) for i in range(38)]
        rows.extend([(38, "a", "outra", RATE * 2, 3.8), (39, "a", "Fala 1.", RATE * 2, 40)])
        train, test = split_samples(rows[::-1])
        self.assertEqual(train, rows[:30])
        self.assertEqual(test, rows[30:38])
        self.assertEqual(split_samples(rows[:2]), ([], []))

    def test_separate_recording(self):
        rows = [(i, "a", str(i), RATE * 2, i) for i in range(4)]
        rows.append((5, "b", "2", RATE * 2, None))
        train, test = split_samples(rows)
        self.assertEqual([r[0] for r in train], [0, 1, 3])
        self.assertEqual(test, rows[-1:])

    def test_old_database_and_status(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            with sqlite3.connect(data / "samples.sqlite3") as db:
                db.execute("CREATE TABLE samples (id TEXT PRIMARY KEY, source TEXT, text TEXT, pcm BLOB)")
            editor = VoiceEditor(data)
            for i in range(3):
                editor.add("a" * 64, str(i), bytes([100, i]) * RATE, i)
            status = editor.status()
            self.assertEqual(status["recordings"], 1)
            self.assertTrue(status["can_train"])
            editor.remove(status["samples"][0]["id"])
            self.assertFalse(editor.status()["can_train"])

    def test_captions_and_insertions(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "a.vtt"
            path.write_text("WEBVTT\n\n00:01.300 --> 00:04.500\nTeste\n")
            self.assertEqual(list(caption_rows(path)), [(1.3, 4.5, "Teste")])
        self.assertEqual(word_errors(["oi"], ["ei"] * 10), 10)

    def test_compare_personal_models(self):
        import json
        from unittest.mock import Mock
        from voice_model import ADAPTER_VERSION
        for candidate_errors, replace in [(0, True), (1, False), (2, False)]:
            with self.subTest(errors=candidate_errors), tempfile.TemporaryDirectory() as folder:
                data = Path(folder)
                editor = VoiceEditor(data)
                weights = data / "adapter.safetensors"
                weights.write_bytes(b"active")
                report = {"improved": True, "version": ADAPTER_VERSION, "training_ids": ["old"]}
                (data / "report.json").write_text(json.dumps(report))
                editor.model = Mock()
                candidate = Mock()
                candidate.save_weights.side_effect = lambda path: Path(path).write_bytes(b"new")
                editor.model.train.return_value = candidate, {
                    "improved": True, "words": 2, "base_errors": 3, "adapted_errors": candidate_errors,
                }
                editor.model.recognize.return_value = {"text": "oi mundo"}
                pcm = bytes([2, 1]) * RATE
                editor.lock.acquire()
                editor.train([("a", "s", "outra", pcm, 0)],
                             [("old", "q", "repetida", pcm, 0), ("b", "q", "olá mundo", pcm, 1)])
                self.assertEqual(weights.read_bytes(), b"new" if replace else b"active")
                self.assertEqual(editor.model.recognize.call_count, 1)
                self.assertFalse(editor.error)
                self.assertEqual("comparison" in editor.status()["report"], not replace)

    def test_portable_adapter(self):
        import hashlib
        import mlx.core as mx
        from voice_model import portable_adapter
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "test.safetensors"
            mx.save_safetensors(str(path), {
                "down.weight": mx.ones((64, 768)), "up.weight": mx.zeros((768, 64))})
            data = portable_adapter(path)
            self.assertEqual(data[:8], b"FLUIV002")
            self.assertEqual(len(data), 8 + 2 * 64 * 768 * 4 + 32)
            self.assertEqual(data[-32:], hashlib.sha256(data[:-32]).digest())
