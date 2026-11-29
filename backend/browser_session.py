"""browser_session.py — klasifikasi landmark yang dikirim kamera browser.

MediaPipe berjalan di perangkat pengunjung; backend hanya menerima 21 titik
per tangan, lalu memakai normalisasi + model + smoother yang sama seperti
pipeline kamera server. Setiap koneksi WebSocket punya session sendiri supaya
tangan dua pengunjung tidak tercampur.
"""
from __future__ import annotations

import logging
import math
import time

import config
from hand_tracker import HandTracker
from recognition import proses_tangan
from smoother import Smoother

log = logging.getLogger(__name__)

_DEFAULT_SIZE = (640, 480)


def _ambil_ukuran(payload: dict, hand: dict) -> tuple[int, int]:
    """Ukuran frame asal untuk normalisasi. Tolak nilai yang tidak masuk akal."""
    for source in (hand, payload):
        try:
            w = int(source.get("width", 0))
            h = int(source.get("height", 0))
        except (TypeError, ValueError):
            continue
        if 16 <= w <= 7680 and 16 <= h <= 4320:
            return w, h
    return _DEFAULT_SIZE


def _bersihkan_landmarks(hand: dict) -> list[list[float]] | None:
    """21 titik (x, y) ternormalisasi, atau None bila data tidak layak."""
    raw = hand.get("landmarks")
    if not isinstance(raw, list) or len(raw) != 21:
        return None
    titik: list[list[float]] = []
    for item in raw:
        if not isinstance(item, (list, tuple)) or len(item) < 2:
            return None
        try:
            x, y = float(item[0]), float(item[1])
        except (TypeError, ValueError):
            return None
        if not math.isfinite(x) or not math.isfinite(y):
            return None
        if x < -0.05 or x > 1.05 or y < -0.05 or y > 1.05:
            return None
        titik.append([x, y])
    return titik


class BrowserSession:
    def __init__(self, models=None, threshold: float | None = None) -> None:
        self.models = models
        self.threshold = float(
            config.CONFIDENCE_THRESHOLD if threshold is None else threshold
        )
        self.tracker = HandTracker(
            max_tangan=config.MAX_NUM_HANDS,
            jarak_maks=config.TRACK_JARAKMAKS,
            hilang_maks=config.TRACK_HILANG_MAKS,
        )
        self._smoothers: dict[int, Smoother] = {}
        self._fps = 0.0
        self._terakhir = 0.0

    # --- kendali -----------------------------------------------------------
    def set_threshold(self, value: float) -> float:
        probe = Smoother(threshold=value)
        self.threshold = probe.threshold
        for smoother in self._smoothers.values():
            smoother.threshold = self.threshold
        return self.threshold

    def reset(self) -> None:
        self.tracker.reset()
        self._smoothers.clear()
        self._fps = 0.0
        self._terakhir = 0.0

    # --- prediksi ----------------------------------------------------------
    def _smoother_for(self, hand_id: int) -> Smoother:
        smoother = self._smoothers.get(hand_id)
        if smoother is None:
            smoother = Smoother(threshold=self.threshold)
            self._smoothers[hand_id] = smoother
        return smoother

    def _buang_smoother(self) -> None:
        hidup = set(self.tracker.known_ids())
        for hand_id in list(self._smoothers):
            if hand_id not in hidup:
                del self._smoothers[hand_id]

    def process(self, payload: dict) -> dict:
        """Payload WS -> snapshot siap dikirim lewat protocol.prediction_message."""
        now = time.monotonic()
        if self._terakhir:
            delta = now - self._terakhir
            if delta > 0:
                sesaat = 1.0 / delta
                self._fps = sesaat if self._fps == 0 else (
                    self._fps * 0.85 + sesaat * 0.15
                )
        self._terakhir = now

        mentah = payload.get("hands") if isinstance(payload, dict) else None
        if not isinstance(mentah, list):
            mentah = []
        mentah = mentah[: config.MAX_NUM_HANDS]

        bersih: list[tuple[dict, list[list[float]], tuple[int, int]]] = []
        for hand in mentah:
            if not isinstance(hand, dict):
                continue
            landmarks = _bersihkan_landmarks(hand)
            if landmarks is None:
                continue
            bersih.append((hand, landmarks, _ambil_ukuran(payload, hand)))

        ids = self.tracker.update([item[1][0] for item in bersih])
        self._buang_smoother()
        hands = [
            proses_tangan(hand_id, landmarks, size, self.models,
                          self._smoother_for(hand_id))
            for hand_id, (_, landmarks, size) in zip(ids, bersih)
        ]

        return {
            "hands": hands,
            "fps": round(self._fps, 1),
            "model": getattr(self.models, "active", config.DEFAULT_MODEL),
            "model_loaded": bool(getattr(self.models, "is_loaded", False)),
            "camera": True,
        }
