"""Evaluate consented local recordings. Outputs metrics only, never transcripts."""
import argparse
import json
import time
from pathlib import Path
from worker import Config, SpeechEngine

parser = argparse.ArgumentParser()
parser.add_argument("manifest", help="JSON array of {audio, language, expectedTerms: []}")
args = parser.parse_args()
manifest_path = Path(args.manifest).resolve()
fixtures = json.loads(manifest_path.read_text())
engine = SpeechEngine(Config.environment())
info = engine.initialize()
measurements = []
for index, fixture in enumerate(fixtures):
    result = engine.transcribe(str(manifest_path.parent / fixture["audio"]), fixture.get("language", "auto"))
    terms = fixture.get("expectedTerms", [])
    matches = sum(term.casefold() in result["text"].casefold() for term in terms)
    measurements.append(dict(index=index, language=fixture.get("language", "auto"), durationSeconds=result["durationSeconds"], inferenceMs=result["inferenceMs"], matchedTerms=matches, expectedTerms=len(terms)))
latencies = sorted(item["inferenceMs"] for item in measurements)
def percentile(p):
    return latencies[min(len(latencies)-1, round((len(latencies)-1)*p))] if latencies else None
print(json.dumps(dict(model=info, measurements=measurements, p50Ms=percentile(.5), p95Ms=percentile(.95)), indent=2))
