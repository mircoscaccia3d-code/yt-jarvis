"""Trascrive un file audio con faster-whisper e salva i tempi in JSON.

Uso: python whisper_transcribe.py <audio> <output.json> [modello]
"""

import json
import os
import sys

sys.stderr.reconfigure(encoding="utf-8", errors="replace")
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def main() -> None:
    if len(sys.argv) < 3:
        print("Uso: whisper_transcribe.py <audio> <output.json> [modello]", file=sys.stderr)
        sys.exit(2)

    audio = sys.argv[1]
    out = sys.argv[2]
    model_name = sys.argv[3] if len(sys.argv) > 3 else os.environ.get("WHISPER_MODEL", "small")
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
    os.makedirs(root, exist_ok=True)

    from faster_whisper import WhisperModel

    print(f"Carico il modello Whisper '{model_name}'...", file=sys.stderr, flush=True)
    threads = max(2, (os.cpu_count() or 4) - 1)
    model = WhisperModel(
        model_name,
        device="cpu",
        compute_type="int8",
        download_root=root,
        cpu_threads=threads,
    )

    print("Trascrivo l'audio...", file=sys.stderr, flush=True)
    segments, info = model.transcribe(
        audio,
        word_timestamps=True,
        vad_filter=True,
        beam_size=1,
        condition_on_previous_text=False,
    )

    result = {"language": info.language, "duration": info.duration, "segments": []}
    for seg in segments:
        words = [
            {"start": float(w.start), "end": float(w.end), "word": w.word}
            for w in (seg.words or [])
        ]
        text = seg.text.strip()
        result["segments"].append(
            {"start": float(seg.start), "end": float(seg.end), "text": text, "words": words}
        )
        print(f"[{seg.start:.0f}s] {text[:70]}", file=sys.stderr, flush=True)

    with open(out, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False)
    print(f"OK: {len(result['segments'])} battute", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
