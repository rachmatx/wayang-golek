# Verifikasi persiapan deploy Railway dan kamera browser

Tanggal: 29 November 2026. Commit: `ede6277` (`feat/railway-deploy-browser-camera`, digabung ke `main`).

## Ruang lingkup

Satu layanan FastAPI menyajikan frontend, API, dan WebSocket. Backend menyimpan model serta smoother; deteksi tangan untuk pengunjung cloud dijalankan di browser, lalu 21 landmark per tangan dikirim lewat WebSocket. Kamera server dipakai jika tersedia (mode lokal).

## Perubahan yang diuji

- `Procfile`, `runtime.txt`, `.python-version`: start command `python -m backend.app`, Python 3.11.11.
- `backend/config.py`: `HOST`/`PORT` mengikuti `PORT` yang disuntik platform; `WAYANG_CAMERA_DISABLED` menonaktifkan pembukaan webcam server.
- `backend/app.py`: endpoint `/api/hand-model`, perintah WS `browser_landmarks` dan `browser_reset`, scope `server`/`browser` pada pesan prediksi.
- `backend/browser_session.py`, `backend/recognition.py`: session per koneksi, normalisasi + model + smoother yang sama dengan pipeline kamera server.
- `frontend/js/browser_camera.js` dan `frontend/js/vendor/mediapipe/`: MediaPipe Tasks Vision 0.10.14 beserta WASM SIMD/non-SIMD disajikan lokal; tidak ada ketergantungan CDN saat runtime.
- `frontend/js/app.js`, `frontend/index.html`, `frontend/css/studio.css`: tombol **Pakai kamera saya**, preview video lokal, toggle `K`, dan **Kembali ke kamera server**.

## Hasil

- `node --test frontend/tools/test_*.mjs`: **202 lulus, 0 gagal**.
- `python backend/tools/test_logika.py`, `test_model_service.py`, `test_kamera.py`, `test_dua_tangan.py`, `test_p2_model.py`: semua lolos.
- `python backend/tools/test_browser_session.py`: 17 pemeriksaan lolos (id stabil, smoother, dua tangan, data rusak, batas dua tangan, scope, session terpisah, ambang).
- Server lokal dengan `WAYANG_CAMERA_DISABLED=1`, `PORT=8123`:
  - `/api/health` → `status: ok`, `model_loaded: true`, `camera: false`.
  - `/api/hand-model` → 200, 7.819.105 byte.
  - `GET /` memuat tombol dan elemen video kamera browser.
  - Bundle `application/javascript`; WASM `application/wasm`.
  - WS `/ws/predict` menerima `browser_landmarks` dan menjawab `prediction` dengan `scope: browser`; `browser_reset` mengembalikan `hands: []`.
- QA browser (Chromium + kamera palsu):
  - MediaPipe termuat dari `/js/vendor/mediapipe/...`, model dari `/api/hand-model`.
  - Video `640x480`, satu track live, prediksi masuk sekitar 19 fps.
  - Tombol start mengaktifkan kamera browser; toggle mati/nyalakan dan **Kembali ke kamera server** berhasil; track kamera dilepas saat kembali.
  - Daftar jaringan tidak memuat permintaan ke CDN atau layanan eksternal lain.

## Batas verifikasi

- Deploy sungguhan ke Railway belum dijalankan dari mesin ini (CLI tidak terpasang / belum terautentikasi). Konfigurasi diverifikasi lewat server lokal dengan variabel lingkungan yang sama.
- Kamera fisik dan akurasi gestur nyata belum diuji; QA browser memakai kamera palsu. Izin kamera pengunjung memerlukan HTTPS atau `localhost`.
- Dokumen verifikasi lama masih mencatat branch `feat/jatim-stage-motion-v03` sebagai konteks historis pada tanggal masing-masing.
