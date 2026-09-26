from types import SimpleNamespace
import pytest
from worker import Config, SpeechEngine, choose_compute, validate_audio

@pytest.mark.parametrize('text,language', [('Search CCJ to AUH tomorrow', 'en'), ('നാളെ കോഴിക്കോട് to Dubai flights check ചെയ്യ്', 'ml'), ('കോഴിക്കോടുനിന്ന് ദുബായിലേക്ക് നാളെ വിമാനങ്ങൾ നോക്കൂ', 'ml')])
def test_unicode_segments_consumed_and_not_translated(text, language):
    calls = []
    class Model:
        def transcribe(self, audio, **kwargs):
            calls.append(kwargs)
            def segments():
                yield SimpleNamespace(text=text)
            return segments(), SimpleNamespace(language=language, language_probability=.9, duration=3)
    engine = SpeechEngine(Config(), lambda *a, **k: Model(), {'int8', 'float32'})
    result = engine.transcribe('fixture.wav')
    assert result['text'] == text
    assert calls[0]['task'] == 'transcribe'
    assert calls[0]['language'] is None


def test_model_loaded_once_and_fallback_reported():
    calls = []
    def factory(*args, **kwargs):
        calls.append(kwargs)
        return object()
    engine = SpeechEngine(Config(compute_type='float16'), factory, {'float32'})
    assert engine.initialize()['fallback'] is True
    engine.initialize()
    assert len(calls) == 1
    assert calls[0]['compute_type'] == 'float32'


def test_invalid_compute():
    with pytest.raises(ValueError):
        choose_compute('int8', set())


def test_english_only_model_rejected(monkeypatch):
    monkeypatch.setenv('AINAD_STT_MODEL', 'small.en')
    with pytest.raises(ValueError):
        Config.environment()


def test_audio_cannot_escape_root(tmp_path):
    root = tmp_path / 'audio'
    root.mkdir()
    valid = root / 'recording-test.wav'
    valid.touch()
    outside = tmp_path / 'recording-secret.wav'
    outside.touch()
    assert validate_audio(str(valid), str(root)) == str(valid)
    with pytest.raises(ValueError):
        validate_audio(str(outside), str(root))
    link = root / 'recording-link.wav'
    link.symlink_to(outside)
    with pytest.raises(ValueError):
        validate_audio(str(link), str(root))
