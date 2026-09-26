"""Private stdio speech worker. No provider credentials, translation or automation."""
import json
import os
import queue
import sys
import threading
import time
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Config:
    model: str = "small"
    device: str = "cpu"
    compute_type: str = "int8"
    language: str = "auto"
    vad: bool = True
    beam_size: int = 5
    previous_text: bool = False
    hotwords: str | None = None

    @classmethod
    def environment(cls):
        def boolean(key, default):
            value = os.getenv(key, default).lower()
            if value not in ("true", "false"):
                raise ValueError("Invalid boolean")
            return value == "true"
        config = cls(
            model=os.getenv("AINAD_STT_MODEL", "small"),
            device=os.getenv("AINAD_STT_DEVICE", "cpu"),
            compute_type=os.getenv("AINAD_STT_COMPUTE_TYPE", "int8"),
            language=os.getenv("AINAD_STT_LANGUAGE", "auto"),
            vad=boolean("AINAD_STT_VAD", "true"),
            beam_size=int(os.getenv("AINAD_STT_BEAM_SIZE", "5")),
            previous_text=boolean("AINAD_STT_CONDITION_ON_PREVIOUS_TEXT", "false"),
            hotwords=os.getenv("AINAD_STT_HOTWORDS") or None,
        )
        if config.model.endswith(".en"):
            raise ValueError("Use a multilingual checkpoint")
        if config.device not in ("cpu", "cuda") or config.language not in ("auto", "en", "ml") or not 1 <= config.beam_size <= 10:
            raise ValueError("Invalid speech configuration")
        return config


def choose_compute(requested, supported):
    if requested in supported:
        return requested
    if "float32" in supported:
        return "float32"
    raise ValueError("No compatible compute type")


class SpeechEngine:
    def __init__(self, config, model_factory=None, supported_types=None):
        self.config = config
        self.model_factory = model_factory
        self.supported_types = supported_types
        self.model = None
        self.info = None

    def initialize(self):
        if self.model is not None:
            return self.info
        started = time.perf_counter()
        if self.model_factory is None:
            from faster_whisper import WhisperModel
            import ctranslate2
            self.model_factory = WhisperModel
            self.supported_types = ctranslate2.get_supported_compute_types(self.config.device)
        compute = choose_compute(self.config.compute_type, self.supported_types)
        self.model = self.model_factory(self.config.model, device=self.config.device, compute_type=compute)
        self.info = dict(model=self.config.model, device=self.config.device, requestedComputeType=self.config.compute_type,
                         computeType=compute, fallback=compute != self.config.compute_type,
                         loadMs=round((time.perf_counter() - started) * 1000))
        return self.info

    def transcribe(self, audio_path, language="auto"):
        if language not in ("auto", "en", "ml"):
            raise ValueError("Invalid language")
        self.initialize()
        language = self.config.language if language == "auto" else language
        started = time.perf_counter()
        segments, info = self.model.transcribe(
            audio_path, task="transcribe", language=None if language == "auto" else language,
            beam_size=self.config.beam_size, vad_filter=self.config.vad,
            condition_on_previous_text=self.config.previous_text, hotwords=self.config.hotwords,
        )
        text = " ".join(segment.text.strip() for segment in segments).strip()
        return dict(text=text, language=info.language, languageProbability=float(info.language_probability),
                    durationSeconds=float(info.duration), inferenceMs=round((time.perf_counter() - started) * 1000))


def validate_audio(value, root):
    candidate = Path(value).resolve(strict=True)
    allowed = Path(root).resolve(strict=True)
    if candidate.parent != allowed or not candidate.name.startswith("recording-") or candidate.suffix != ".wav":
        raise ValueError("Invalid audio")
    return str(candidate)


def serve():
    # Reader remains responsive to pipe closure even while CTranslate2 is computing.
    requests = queue.Queue(maxsize=8)
    def read():
        while True:
            line = sys.stdin.buffer.readline(100001)
            if not line:
                os._exit(0)
            if len(line) > 100000:
                os._exit(2)
            try:
                requests.put_nowait(line)
            except queue.Full:
                os._exit(2)
    threading.Thread(target=read, daemon=True).start()
    engine = None
    while True:
        request_id = "invalid"
        method = None
        try:
            request = json.loads(requests.get())
            request_id = request["id"]
            method = request["method"]
            if request.get("v") != 1 or not isinstance(request_id, str) or method not in ("initialize", "transcribe"):
                raise ValueError("Invalid request")
            if engine is None:
                engine = SpeechEngine(Config.environment())
            if method == "initialize":
                result = engine.initialize()
            else:
                params = request["params"]
                audio = validate_audio(params["audioPath"], os.environ["AINAD_AUDIO_ROOT"])
                result = engine.transcribe(audio, params.get("language", "auto"))
            reply = dict(v=1, id=request_id, ok=True, result=result)
        except Exception:
            code = "model_load_failed" if method == "initialize" else "invalid_audio" if method == "transcribe" and engine and engine.model is None else "speech_failed"
            reply = dict(v=1, id=request_id, ok=False, error=dict(code=code))
        print(json.dumps(reply, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    serve()
