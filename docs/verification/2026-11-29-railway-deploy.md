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

## Insiden build Railway dan perbaikannya

Deploy pertama di Railway gagal dengan log: *Detected Python → Using pip → No start command detected*. Railpack terbaru memakai `Procfile` hanya sebagai fallback dan mengharapkan start command lewat `railpack.json` atau konfigurasi Railway. Commit yang ditampilkan Railway (`58ca195f`) juga bukan commit `main` saat ini.

Perbaikan yang diterapkan:

- `railpack.json`: `deploy.startCommand = "python -m backend.app"`, `provider = "python"`.
- `railway.toml`: `deploy.startCommand = "python -m backend.app"`, healthcheck `/api/health`, restart `ON_FAILURE`.
- `Procfile` tetap dipertahankan untuk builder lama.
- README diperbarui: deploy dari `main`, termasuk fallback start command manual di dashboard.

## Mode awal kamera browser

- `/api/health` kini mengabarkan `camera_disabled` dari `config.CAMERA_DISABLED`.
- `railway.toml` menetapkan `WAYANG_CAMERA_DISABLED=1` lewat `deploy.variables`, jadi tidak bergantung variable manual di dashboard.
- Frontend memakai penanda itu untuk memilih mode browser sebagai awal di cloud; pilihan pengguna disimpan di `localStorage` (`wayang.camera-mode`) dan selalu dihormati.
- Izin kamera masih perlu satu klik **Pakai kamera saya** karena `getUserMedia` tidak boleh dipanggil otomatis saat halaman dibuka.
- Tombol **Kamera server** ditambahkan di Pengaturan untuk berpindah kembali; mode latihan tetap tersedia.
- `node --test frontend/tools/test_*.mjs`: **203 lulus, 0 gagal** setelah perubahan ini.

Setelah commit perbaikan ini, Railway perlu menjalankan deploy ulang dari commit terbaru `main`, bukan build lama.

## Suara dialog lakon

- `frontend/js/story_voice.js` memetakan giliran lakon ke baris manual dengan gestur dan nomor giliran yang sama; `app.js` memakainya untuk teks balon dan perintah `Teater.say`.
- Berkas MP3 yang dipakai sudah ada di `assets/audio/dialog/<karakter>/` untuk Klasik/Arjuna/Gatotkaca/Cepot.
- `frontend/tools/generate_story_voice.py` membaca 18 baris dari `performance-core.js`, menghasilkan 36 MP3 edge-tts (`id-ID-ArdiNeural`, rate/pitch berbeda) untuk Semar dan Bagong, lalu menulis `js/story_audio.js`. Generator hanya dipakai saat build aset; tidak ada dependensi baru di `requirements.txt`.
- `node --test frontend/tools/test_story_voice.mjs`: 5 pemeriksaan lolos, termasuk 18 baris per tokoh dan keberadaan berkasnya.
- Total `node --test frontend/tools/test_*.mjs`: **208 lulus, 0 gagal**.
- QA browser: saat **Tonton contoh** dengan P2 Bagong, jaringan memuat `assets/audio/dialog/bagong/lakon-01-jempol-reply.mp3` dan `lakon-02-telunjuk-reply.mp3` (206), bukan TTS.

## Perbaikan tata letak laci teknis

- `.laci-isi` diubah dari grid menjadi flex column; kartu tidak lagi terkena `stretch` baris grid saat tinggi laci penuh.
- `.laci .kartu` memakai `flex: 0 0 auto` dan `.laci .kartu-hasil` memakai `min-height: auto`, sehingga hint tetap di dalam kartu.
- Di viewport 508×904 dengan kamera server dinonaktifkan, sebelum perbaikan hint melampaui kartu sebesar 14 px dan menimpa kartu bawah; sesudah perbaikan hint berada di dalam kartu (18 px ruang) dengan jarak 14 px antarkartu.
- `node --test frontend/tools/test_*.mjs`: **209 lulus, 0 gagal**.

## Batas verifikasi

- Deploy sungguhan ke Railway belum dijalankan dari mesin ini (CLI tidak terpasang / belum terautentikasi). Konfigurasi diverifikasi lewat server lokal dengan variabel lingkungan yang sama.
- Kamera fisik dan akurasi gestur nyata belum diuji; QA browser memakai kamera palsu. Izin kamera pengunjung memerlukan HTTPS atau `localhost`.
- Dokumen verifikasi lama masih mencatat branch `feat/jatim-stage-motion-v03` sebagai konteks historis pada tanggal masing-masing.
