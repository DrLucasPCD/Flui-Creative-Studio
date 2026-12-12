"""Serve Flui and its personal Whisper model on the Mac's loopback interface."""

import argparse
import base64
import hashlib
import json
import mimetypes
import re
import shutil
import sqlite3
import subprocess
import threading
from contextlib import contextmanager
from html import unescape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

import numpy as np

from voice_model import ADAPTER_VERSION, RATE, VoiceModel, as_chunks, portable_adapter, score_words, word_errors

ROOT = Path(__file__).resolve().parents[1]
DATA = Path.home() / "Library/Application Support/Flui/Minha voz"
STATIC_FILES = {
    "index.html", "app.js", "styles.css", "voice-training.js", "speech-captions.js",
    "voice-memory.js", "voice-adapter.js", "service-worker.js", "manifest.webmanifest",
}
STATIC_DIRS = {"assets", "filters", "icons", "vendor"}


def save_sample(db, source, text, pcm, start=None):
    if not isinstance(source, str) or not re.fullmatch(r"[0-9a-f]{64}", source):
        raise ValueError("Gravação de origem inválida.")
    if not isinstance(text, str) or len(text) > 500 or not score_words(text):
        raise ValueError("Revise o texto da fala antes de adicionar o trecho.")
    if len(pcm) % 2 or not 0.5 <= len(pcm) / (2 * RATE) <= 20:
        raise ValueError("Escolha uma fala de 0,5 a 20 segundos.")
    if np.max(np.abs(np.frombuffer(pcm, "<i2").astype(np.float32))) < 32:
        raise ValueError("Este trecho está silencioso.")
    if start is not None and (not isinstance(start, (float, int)) or not 0 <= start < 10**8):
        raise ValueError("Tempo inicial inválido.")
    sample_id = hashlib.sha256(pcm).hexdigest()
    with sqlite3.connect(db) as connection:
        connection.execute(
            """INSERT INTO samples (id, source, text, pcm, start) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET text=excluded.text,
               start=CASE WHEN samples.source=excluded.source THEN coalesce(excluded.start,samples.start)
                          ELSE samples.start END""", (sample_id, source, text.strip(), pcm, start),
        )
    return sample_id


def decode_pcm(pcm):
    return np.frombuffer(pcm, "<i2").astype(np.float32) / 32768


def split_samples(rows):
    sources = list(dict.fromkeys(row[1] for row in rows))
    if len(sources) == 1:
        # A provisional test within one recording needs timed, disjoint audio.
        timed = sorted((row for row in rows if len(row) >= 5 and row[4] is not None), key=lambda row: row[4])
        unique = []
        seen = set()
        last_end = 0
        for row in timed:
            phrase = tuple(score_words(row[2]))
            if row[4] < last_end - 1e-6 or phrase in seen:
                continue
            unique.append(row)
            seen.add(phrase)
            size = row[3] if isinstance(row[3], int) else len(row[3])
            last_end = row[4] + size / (2 * RATE)
        if len(unique) < 3:
            return [], []
        count = (len(unique) + 4) // 5
        return unique[:-count], unique[-count:]
    for source in reversed(sources):
        distinct = {}
        for row in rows:
            if row[1] == source:
                distinct.setdefault(tuple(score_words(row[2])), row)
        validation = list(distinct.values())
        phrases = set(distinct)
        training = [row for row in rows if row[1] != source and tuple(score_words(row[2])) not in phrases]
        if len(training) >= 2 and validation:
            return training, validation
    return [], []


CUE_TIMING = re.compile(
    r"(?m)^\s*((?:\d+:)?\d{2}:\d{2}[,.]\d{3})\s+-->\s+"
    r"((?:\d+:)?\d{2}:\d{2}[,.]\d{3})(?:[^\S\n].*)?$"
)


def caption_rows(path):
    def seconds(value):
        result = 0
        for component in value.replace(",", ".").split(":"):
            result = result * 60 + float(component)
        return result
    for block in re.split(r"\n[^\S\n]*\n", path.read_text(encoding="utf-8-sig")):
        timing = CUE_TIMING.search(block)
        if not timing:
            continue
        text = unescape(re.sub(r"<[^>]*>", "", block[timing.end():]))
        text = " ".join(text.split())
        if text:
            yield seconds(timing[1]), seconds(timing[2]), text


def source_id(media):
    size = media.stat().st_size
    with media.open("rb") as stream:
        first = stream.read(65536)
        stream.seek(max(0, size - 65536))
        last = stream.read(65536)
    return hashlib.sha256(f"{size}\n".encode() + first + last).hexdigest()


def import_captions(editor, media, captions):
    rows = list(caption_rows(captions))
    if not rows:
        raise ValueError("O arquivo deve conter legendas SRT ou VTT com tempos.")
    pcm = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(media), "-map", "0:a:0",
        "-ac", "1", "-ar", str(RATE), "-f", "s16le", "-",
    ], capture_output=True, check=True).stdout
    source = source_id(media)
    saved = skipped = 0
    with editor.operation():
        for start, end, text in rows:
            first = round(start * RATE) * 2
            last = round(end * RATE) * 2
            try:
                if first < 0 or last > len(pcm) + RATE // 5:
                    raise ValueError("Legenda fora da duração do áudio.")
                save_sample(editor.db, source, text, pcm[first:last], start)
                saved += 1
            except ValueError:
                skipped += 1
    return saved, skipped


class VoiceEditor:
    def __init__(self, directory):
        directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.directory = directory
        self.db = directory / "samples.sqlite3"
        with sqlite3.connect(self.db) as connection:
            connection.execute("CREATE TABLE IF NOT EXISTS samples (id TEXT PRIMARY KEY, source TEXT, text TEXT, pcm BLOB)")
            if "start" not in {c[1] for c in connection.execute("PRAGMA table_info(samples)")}:
                connection.execute("ALTER TABLE samples ADD COLUMN start REAL")
        self.lock = threading.Lock()
        self.progress = ""
        self.error = ""
        self.model = None

    def status(self):
        with sqlite3.connect(self.db) as connection:
            rows = connection.execute("SELECT id, source, text, length(pcm), start FROM samples ORDER BY rowid").fetchall()
        report = None
        path = self.directory / "report.json"
        if path.is_file():
            report = json.loads(path.read_text())
        ready = bool(report and report.get("version") == ADAPTER_VERSION and report.get("improved")
                     and (self.directory / "adapter.safetensors").is_file())
        return {
            "samples": [{"id": i, "text": text, "seconds": size / (2 * RATE)} for i, _, text, size, _ in rows],
            "recordings": len({source for _, source, _, _, _ in rows}),
            "can_train": bool(split_samples(rows)[0]), "ready": ready,
            "report": report, "progress": self.progress, "error": self.error,
        }

    @contextmanager
    def operation(self):
        if not self.lock.acquire(blocking=False):
            raise ValueError("Aguarde a operação atual terminar.")
        try:
            yield
        finally:
            self.lock.release()

    def add(self, source, text, pcm, start=None):
        with self.operation():
            save_sample(self.db, source, text, pcm, start)

    def remove(self, sample_id):
        with self.operation(), sqlite3.connect(self.db) as connection:
            if connection.execute("DELETE FROM samples WHERE id=?", (sample_id,)).rowcount:
                # Discard any fitted weights that may contain information from the deleted clip.
                (self.directory / "report.json").unlink(missing_ok=True)
                (self.directory / "adapter.safetensors").unlink(missing_ok=True)

    def get_model(self):
        if self.model is None:
            self.model = VoiceModel()
        return self.model

    def start_training(self):
        if not self.lock.acquire(blocking=False):
            raise ValueError("Aguarde a operação atual terminar.")
        try:
            with sqlite3.connect(self.db) as connection:
                rows = connection.execute("SELECT id, source, text, pcm, start FROM samples ORDER BY rowid").fetchall()
            training, validation = split_samples(rows)
            if not training:
                raise ValueError("Adicione mais trechos com falas diferentes e tempos sem sobreposição.")
            self.error = ""
            self.progress = "Carregando Whisper Small…"
            threading.Thread(target=self.train, args=(training, validation), daemon=True).start()
        except Exception:
            self.lock.release()
            raise

    def train(self, training, validation):
        def prepare(rows):
            return [(decode_pcm(pcm), text) for _, _, text, pcm, _ in rows]
        def progress(message):
            self.progress = message
        try:
            status = self.status()
            current = status["report"] if status["ready"] else None
            if current:
                # Compare both adapters on identical clips neither has trained on.
                seen = set(current.get("training_ids", []))
                validation = [row for row in validation if row[0] not in seen]
                if not validation:
                    raise ValueError("Adicione novas falas para comparar com o modelo atual.")
            model = self.get_model()
            test = prepare(validation)
            adapter, report = model.train(prepare(training), test, progress)
            report["version"] = ADAPTER_VERSION
            report["training_ids"] = [row[0] for row in training]
            report["same_recording"] = bool({r[1] for r in training} & {r[1] for r in validation})
            weights = self.directory / "adapter.safetensors"
            report_path = self.directory / "report.json"
            replace = report["improved"]
            if current:
                active = model.load_adapter(weights)
                errors = 0
                for i, (audio, text) in enumerate(test, 1):
                    progress(f"Conferindo modelo atual · {i}/{len(test)}")
                    errors += word_errors(score_words(text), score_words(model.recognize(audio, active)["text"]))
                replace = replace and report["adapted_errors"] < errors
                if replace:
                    report["previous_errors"] = errors
                else:
                    report = {**current, "comparison": {
                        "words": report["words"], "test_samples": len(test),
                        "active_errors": errors, "candidate_errors": report["adapted_errors"],
                        "candidate_samples": len(training), "base_errors": report["base_errors"],
                    }}
            if replace:
                pending = self.directory / "pending.safetensors"
                adapter.save_weights(str(pending))
                pending.replace(weights)
            elif not current:
                weights.unlink(missing_ok=True)
            pending_report = self.directory / "report.tmp"
            pending_report.write_text(json.dumps(report))
            pending_report.replace(report_path)
        except Exception as error:
            self.error = str(error)
        finally:
            self.progress = ""
            self.lock.release()

    def recognize(self, pcm):
        if len(pcm) < RATE or len(pcm) % 2:
            raise ValueError("Áudio inválido para transcrição.")
        if not self.lock.acquire(blocking=False):
            raise ValueError("Aguarde a operação atual terminar.")
        try:
            if not self.status()["ready"]:
                raise ValueError("O treino ainda não produziu um modelo aprovado pela comparação.")
            model = self.get_model()
            adapter = model.load_adapter(self.directory / "adapter.safetensors")
            return as_chunks(model.recognize(decode_pcm(pcm), adapter), len(pcm) // 2)
        finally:
            self.lock.release()


class EditorRequest(BaseHTTPRequestHandler):
    def do_GET(self):
        if not self.valid_origin():
            return self.respond_json({"error": "Origem inválida."}, 403)
        route = urlsplit(self.path).path
        if route == "/voice/status":
            return self.respond_json(self.server.editor.status())
        relative = unquote(route).lstrip("/") or "index.html"
        try:
            path = (ROOT / relative).resolve()
            parts = path.relative_to(ROOT).parts
        except ValueError:
            parts = ()
        if not parts or not (relative in STATIC_FILES or parts[0] in STATIC_DIRS) or not path.is_file():
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", mimetypes.guess_type(path)[0] or "application/octet-stream")
        self.send_header("Content-Length", str(path.stat().st_size))
        self.end_headers()
        with path.open("rb") as file:
            shutil.copyfileobj(file, self.wfile)

    def do_POST(self):
        if not self.valid_origin() or self.headers.get("Origin") != self.server.origin:
            return self.respond_json({"error": "Origem inválida."}, 403)
        route = urlsplit(self.path).path
        editor = self.server.editor
        try:
            if route == "/voice/export":
                with editor.operation():
                    if not editor.status()["ready"]:
                        raise ValueError("Nenhum modelo de voz disponível.")
                    data = portable_adapter(editor.directory / "adapter.safetensors")
                self.send_response(200)
                self.send_header("Content-Type", "application/octet-stream")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)
                return
            if route == "/voice/transcribe":
                if self.headers.get("Content-Type") != "application/octet-stream":
                    raise ValueError("Formato de áudio inválido.")
                return self.respond_json(editor.recognize(self.read_body(128 * 1024 * 1024)))
            if route == "/voice/train":
                editor.start_training()
            elif route == "/voice/sample":
                sample = json.loads(self.read_body(1024 * 1024))
                if not isinstance(sample, dict):
                    raise ValueError("Amostra inválida.")
                editor.add(sample.get("source"), sample.get("text"), base64.b64decode(sample["pcm"], validate=True), sample.get("start"))
            elif route == "/voice/remove":
                sample = json.loads(self.read_body(1024))
                editor.remove(sample["id"])
            else:
                return self.send_error(404)
        except (ValueError, KeyError, TypeError) as error:
            return self.respond_json({"error": str(error)}, 400)
        except Exception as error:
            return self.respond_json({"error": str(error)}, 500)
        self.respond_json({"ok": True})

    def valid_origin(self):
        return self.headers.get("Host") == self.server.host and self.headers.get("Origin") in (None, self.server.origin)

    def read_body(self, limit):
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= limit:
            raise ValueError("Tamanho de áudio inválido.")
        return self.rfile.read(length)

    def respond_json(self, value, status=200):
        content = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(content)))
        self.end_headers()
        self.wfile.write(content)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=4321)
    parser.add_argument("--data", type=Path, default=DATA)
    parser.add_argument("--importar", type=Path, nargs=2, metavar=("VÍDEO", "LEGENDA"))
    args = parser.parse_args()
    editor = VoiceEditor(args.data.expanduser())
    if args.importar:
        saved, skipped = import_captions(editor, *args.importar)
        print(f"{saved} trechos salvos. {skipped} ignorados por duração, silêncio ou texto inválido.")
        raise SystemExit(0 if saved else 1)
    with ThreadingHTTPServer(("127.0.0.1", args.port), EditorRequest) as server:
        server.editor = editor
        server.host = f"127.0.0.1:{server.server_port}"
        server.origin = f"http://{server.host}"
        print(f"Flui · Minha voz em {server.origin}", flush=True)
        server.serve_forever()
