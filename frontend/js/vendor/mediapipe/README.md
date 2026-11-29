# MediaPipe Tasks Vision (aset vendor)

Berkas di folder ini adalah salinan lokal dari paket npm
`@mediapipe/tasks-vision@0.10.14` (lisensi Apache-2.0):
https://www.npmjs.com/package/@mediapipe/tasks-vision

- `vision_bundle.js` — versi `.mjs` dari paket, disimpan dengan ekstensi `.js`
  agar server statis mengirim MIME `text/javascript` (dibutuhkan `import()`).
- `wasm/` — loader dan biner WASM SIMD + non-SIMD yang dipakai `FilesetResolver`.

Model pelacak tangan tidak disalin ke sini: aplikasi menyajikan
`backend/assets/hand_landmarker.task` melalui endpoint `/api/hand-model`, supaya
tidak ada duplikasi biner 7,8 MB di repositori.

Deteksi berjalan di browser pengunjung; hanya 21 landmark per tangan yang
dikirim ke backend untuk diklasifikasi memakai model yang sama dengan mode
kamera server.
