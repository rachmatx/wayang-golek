"""Uji session kamera browser tanpa model asli maupun WebSocket.

    python backend/tools/test_browser_session.py
"""
from __future__ import annotations

import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))

import config  # noqa: E402
from browser_session import BrowserSession  # noqa: E402
from protocol import prediction_message  # noqa: E402

GAGAL = 0


def cek(nama: str, kondisi: bool) -> None:
    global GAGAL
    print(f"[{'OK  ' if kondisi else 'GAGAL'}] {nama}")
    if not kondisi:
        GAGAL += 1


class ModelTiruan:
    active = "mlp"
    is_loaded = True

    def __init__(self, label: str = "telapak_terbuka") -> None:
        self.label = label

    def predict(self, features):
        if len(features) != config.FEATURE_COUNT:
            return None
        return {
            "label": self.label,
            "confidence": 0.95,
            "top3": [[self.label, 0.95]],
        }


def tangan(cx: float = 0.5, cy: float = 0.5) -> list[list[float]]:
    titik = [[cx, cy]]
    for i in range(1, 21):
        titik.append([cx + 0.01 * i, cy + 0.005 * i])
    titik[9] = [cx + 0.1, cy]
    return titik


def payload(*tangan_list, width=640, height=480):
    return {
        "hands": [{"landmarks": t} for t in tangan_list],
        "width": width,
        "height": height,
    }


def main() -> int:
    session = BrowserSession(models=ModelTiruan())

    kosong = session.process(payload())
    cek("tanpa tangan -> hands kosong", kosong["hands"] == [])
    cek("kamera dilaporkan aktif", kosong["camera"] is True)
    cek("model ikut dilaporkan", kosong["model"] == "mlp" and kosong["model_loaded"])

    ids = []
    hasil = None
    for _ in range(4):
        hasil = session.process(payload(tangan()))
        ids.append(hasil["hands"][0]["id"])
    cek("id tangan stabil", len(set(ids)) == 1)
    cek("gestur terbaca setelah smoother", hasil["hands"][0]["state"] == "ok")
    cek("gestur sesuai model", hasil["hands"][0]["gesture"] == "telapak_terbuka")
    cek("wrist ikut dikirim", math.isclose(hasil["hands"][0]["wrist_x"], 0.5))

    dua = session.process(payload(tangan(0.3), tangan(0.7)))
    cek("dua tangan -> dua entri", len(dua["hands"]) == 2)
    cek("dua tangan -> id berbeda", dua["hands"][0]["id"] != dua["hands"][1]["id"])

    rusak = session.process({
        "hands": [
            {"landmarks": [[float("nan"), 0.2]] + [[0.1, 0.2]] * 20},
            {"landmarks": [[0.2, 0.2]] * 21},  # jarak 0->9 nol
        ]
    })
    cek("data rusak tidak menjatuhkan session", len(rusak["hands"]) == 1)
    cek("landmark tak valid tetap dilaporkan ragu",
        rusak["hands"][0]["state"] == "unknown")
    cek("lebih dari dua tangan dibatasi", len(
        session.process(payload(tangan(0.1), tangan(0.4), tangan(0.8)))["hands"]) == 2)

    pesan = prediction_message(hasil, scope="browser")
    cek("pesan browser bertanda scope", pesan["scope"] == "browser")
    cek("kontrak hands tetap sama", set(pesan["hands"][0]) >= {
        "id", "gesture", "confidence", "wrist_x", "wrist_y", "state"})

    lain = BrowserSession(models=ModelTiruan("kepalan"))
    awal = lain.process(payload(tangan()))
    cek("session berbeda mulai dari id 0", awal["hands"][0]["id"] == 0)
    for _ in range(3):
        awal = lain.process(payload(tangan()))
    cek("session berbeda memakai model sendiri",
        awal["hands"][0]["gesture"] == "kepalan")
    cek("ambang bisa diubah", lain.set_threshold(0.5) == 0.5)

    return 1 if GAGAL else 0


if __name__ == "__main__":
    raise SystemExit(main())
