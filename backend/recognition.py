"""recognition.py — pengolahan satu tangan yang dipakai dua sumber gambar.

Sumber gambar bisa berupa frame webcam server (pipeline.py) atau 21 landmark
yang dikirim browser pengunjung (browser_session.py). Keduanya memakai
normalisasi, model, dan smoother yang sama supaya hasilnya identik.
"""
from __future__ import annotations

import logging

from features import normalize_landmarks

log = logging.getLogger(__name__)


def proses_tangan(hand_id: int, landmarks, image_size, models, smoother) -> dict:
    """Satu tangan -> hasil smoother. State 'unknown' kalau belum yakin.

    `landmarks` berisi 21 titik (x, y[, z]) ternormalisasi 0..1.
    `image_size` = (lebar, tinggi) frame asal, dipakai normalize_landmarks
    supaya bentuk tangan tidak ikut gepeng mengikuti aspect ratio.
    """
    hasil = {
        "id": int(hand_id),
        "gesture": None,
        "confidence": 0.0,
        "wrist_x": round(float(landmarks[0][0]), 4),
        "wrist_y": round(float(landmarks[0][1]), 4),
        "state": "unknown",
        "top3": [],
        "landmarks": [
            [round(float(p[0]), 4), round(float(p[1]), 4)] for p in landmarks
        ],
    }

    try:
        features = normalize_landmarks(landmarks, image_size=image_size)
    except ValueError as exc:
        log.debug("landmark tidak valid: %s", exc)
        return hasil

    prediction = models.predict(features) if models is not None else None
    if prediction is None:
        return hasil

    result = smoother.update(prediction["label"], prediction["confidence"])
    hasil["state"] = result["state"]
    hasil["gesture"] = result["gesture"]
    hasil["confidence"] = round(float(result["confidence"]), 4)
    hasil["top3"] = prediction["top3"]
    return hasil
