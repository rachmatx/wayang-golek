"""Buat MP3 dialog lakon untuk tokoh yang belum punya rekaman.

Sumber naskah dibaca langsung dari js/performance-core.js supaya teks balon,
pemetaan, dan audio tidak bisa beda. Output:

  assets/audio/dialog/<karakter>/lakon-NN-<gestur>-<lead|reply>.mp3
  js/story_audio.js  (window.DialogAudio.<karakter> untuk baris lakon)

Pakai edge-tts (gratis, tanpa API key). Pasang dulu:

    pip install edge-tts

Jalankan dari akar proyek:

    python frontend/tools/generate_story_voice.py

Tambahkan --force untuk menimpa berkas yang sudah ada. Kualitas suara
bergantung layanan edge-tts; kalau kurang bagus, ganti file MP3-nya dengan
hasil Fish Audio / ElevenLabs dengan nama berkas yang sama lalu jalankan
ulang dengan --force --no-audio bila hanya ingin menyusun ulang peta.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
BEATS = ROOT / "frontend" / "js" / "performance-core.js"
AUDIO = ROOT / "frontend" / "assets" / "audio" / "dialog"
PETA = ROOT / "frontend" / "js" / "story_audio.js"

# edge-tts: suara Indonesia. Perkiraan karakter lewat rate/pitch, bukan klaim
# bahwa ini reproduksi suara tokoh wayang tertentu.
KARAKTER = {
    "semar": {
        "voice": "id-ID-ArdiNeural",
        "rate": "-12%",
        "pitch": "-18Hz",
    },
    "bagong": {
        "voice": "id-ID-ArdiNeural",
        "rate": "+10%",
        "pitch": "+16Hz",
    },
}

POLA = re.compile(
    r"gesture:'([^']+)',reply:'([^']+)'[\s\S]*?"
    r"line:'([^']*)',answer:'([^']*)'"
)


def baca_lakon() -> list[dict]:
    teks = BEATS.read_text(encoding="utf-8")
    hasil = []
    for i, (gesture, reply, line, answer) in enumerate(POLA.findall(teks), 1):
        hasil.append({
            "no": i,
            "lead": {"gesture": gesture, "text": line},
            "reply": {"gesture": reply, "text": answer},
        })
    if not hasil:
        raise SystemExit("tidak ada baris lakon yang terbaca dari performance-core.js")
    return hasil


async def generate(items: list[dict], force: bool) -> int:
    try:
        import edge_tts
    except ImportError:
        raise SystemExit("edge-tts belum terpasang: pip install edge-tts")

    dibuat = 0
    for karakter, setelan in KARAKTER.items():
        folder = AUDIO / karakter
        folder.mkdir(parents=True, exist_ok=True)
        for item in items:
            for peran in ("lead", "reply"):
                baris = item[peran]
                nama = f"lakon-{item['no']:02d}-{baris['gesture']}-{peran}.mp3"
                tujuan = folder / nama
                if tujuan.exists() and not force:
                    continue
                ucapan = edge_tts.Communicate(
                    baris["text"],
                    setelan["voice"],
                    rate=setelan["rate"],
                    pitch=setelan["pitch"],
                )
                await ucapan.save(str(tujuan))
                if not tujuan.exists() or tujuan.stat().st_size < 1000:
                    raise SystemExit(f"gagal membuat {tujuan}")
                dibuat += 1
                print(f"[{karakter}] {nama} <- {baris['text']}")
    return dibuat


def tulis_peta(items: list[dict]) -> None:
    peta: dict[str, dict[str, str]] = {}
    for karakter in KARAKTER:
        entri: dict[str, str] = {}
        for item in items:
            for peran in ("lead", "reply"):
                baris = item[peran]
                nama = f"lakon-{item['no']:02d}-{baris['gesture']}-{peran}.mp3"
                entri[baris["text"]] = f"dialog/{karakter}/{nama}"
        peta[karakter] = entri

    isi = (
        "/* Dibangkitkan oleh frontend/tools/generate_story_voice.py. Jangan "
        "edit manual.\n"
        " * Berisi dialog lakon untuk tokoh yang tidak punya rekaman manual.\n"
        " * Dimuat setelah dialog_audio.js, sebelum story_voice.js. */\n"
        "(function () {\n"
        '  "use strict";\n'
        "  window.DialogAudio = window.DialogAudio || {};\n"
    )
    for karakter, entri in peta.items():
        isi += f"  window.DialogAudio[{json.dumps(karakter)}] = "
        isi += json.dumps(entri, ensure_ascii=False, indent=2).replace("\n", "\n  ")
        isi += ";\n"
    isi += "})();\n"
    PETA.write_text(isi, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--force", action="store_true", help="timpa berkas yang ada")
    parser.add_argument("--no-audio", action="store_true",
                        help="tulis ulang peta saja, tanpa memanggil edge-tts")
    args = parser.parse_args()

    items = baca_lakon()
    print(f"{len(items)} adegan terbaca dari performance-core.js")
    if not args.no_audio:
        dibuat = asyncio.run(generate(items, args.force))
        print(f"{dibuat} berkas audio dibuat/ditimpa")
    tulis_peta(items)
    print(f"peta ditulis: {PETA.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
