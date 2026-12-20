"""Trascrive più pezzi audio con un solo caricamento del modello Whisper.

Uso: python whisper_pieces.py <manifest.json> <output.json> [modello]
Il manifest è: {"pieces": [{"file": "piece-1.wav", "offset": 12.5}, ...]}
"""

import json
import os
import sys

sys.stderr.reconfigure(encoding="utf-8", errors="replace")
sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def main() -> None:
    if len(sys.argv) < 3:
        print("Uso: whisper_pieces.py <manifest.json> <output.json> [modello]", file=sys.stderr)
        sys.exit(2)

    manifest_path = sys.argv[1]
    out_path = sys.argv[2]
    model_name = sys.argv[3] if len(sys.argv) > 3 else os.environ.get("WHISPER_MODEL", "small")
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "models")
    os.makedirs(root, exist_ok=True)

    with open(manifest_path, "r", encoding="utf-8") as handle:
        pieces = json.load(handle).get("pieces", [])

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
    base_dir = os.path.dirname(os.path.abspath(manifest_path))

    result = {"pieces": []}
    for number, piece in enumerate(pieces, start=1):
        file_path = piece["file"] if os.path.isabs(piece["file"]) else os.path.join(base_dir, piece["file"])
        offset = float(piece.get("offset", 0.0))
        print(f"Trascrivo il pezzo {number} di {len(pieces)}...", file=sys.stderr, flush=True)
        segments, _info = model.transcribe(
            file_path,
            beam_size=1,
            vad_filter=True,
            condition_on_previous_text=False,
        )
        items = []
        for seg in segments:
            text = seg.text.strip()
            if not text:
                continue
            items.append(
                {
                    "start": float(seg.start) + offset,
                    "end": float(seg.end) + offset,
                    "text": text,
                }
            )
        result["pieces"].append({"offset": offset, "segments": items})
        print(f"  {len(items)} battute", file=sys.stderr, flush=True)

    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(result, handle, ensure_ascii=False)
    total = sum(len(piece["segments"]) for piece in result["pieces"])
    print(f"OK: {total} battute", file=sys.stderr, flush=True)


if __name__ == "__main__":
    main()
