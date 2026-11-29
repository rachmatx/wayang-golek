/* browser_camera.js — deteksi tangan di perangkat pengunjung.
 *
 * Backend cloud tidak punya webcam. Modul ini menjalankan MediaPipe
 * HandLandmarker di browser, lalu meneruskan 21 landmark per tangan lewat
 * WebSocket. Klasifikasi (model MLP/RF + smoother) tetap di backend supaya
 * hasilnya identik dengan mode kamera server.
 */
(function () {
  "use strict";

  const BUNDLE = "/js/vendor/mediapipe/vision_bundle.js";
  const WASM = "/js/vendor/mediapipe/wasm";
  const MODEL = "/api/hand-model";
  const FRAME_MS = 40; // ~25 fps cukup untuk gestur, lebih hemat baterai.

  let bundlePromise = null;

  function muatBundle() {
    if (!bundlePromise) bundlePromise = import(BUNDLE);
    return bundlePromise;
  }

  function create(options) {
    const video = options.video;
    let stream = null;
    let landmarker = null;
    let raf = 0;
    let aktif = false;
    let terakhir = 0;

    function bersihkan() {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      if (stream) {
        stream.getTracks().forEach(function (track) { track.stop(); });
        stream = null;
      }
      if (video) video.srcObject = null;
      if (landmarker && typeof landmarker.close === "function") landmarker.close();
      landmarker = null;
    }

    function loop(now) {
      if (!aktif) return;
      raf = requestAnimationFrame(loop);
      if (now - terakhir < FRAME_MS) return;
      if (!video || video.readyState < 2 || !video.videoWidth) return;
      terakhir = now;
      try {
        const hasil = landmarker.detectForVideo(video, now);
        const landmarks = hasil.landmarks || [];
        const hands = landmarks.map(function (titik) {
          // Kamera server membalik frame sebelum dibaca MediaPipe. Balik x di
          // sini supaya arah wayang sama dengan arah tangan di preview.
          return {
            landmarks: titik.map(function (p) { return [1 - p.x, p.y]; })
          };
        });
        options.onLandmarks({
          hands: hands,
          width: video.videoWidth,
          height: video.videoHeight,
        });
      } catch (error) {
        options.onError(error);
      }
    }

    async function start() {
      if (aktif) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error("browser tidak menyediakan kamera (perlu HTTPS atau localhost)");
      }
      aktif = true;
      try {
        options.onStatus("loading");
        const mod = await muatBundle();
        const vision = await mod.FilesetResolver.forVisionTasks(WASM);
        landmarker = await mod.HandLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: MODEL, delegate: "CPU" },
          runningMode: "VIDEO",
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        stream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
          audio: false,
        });
        if (!aktif) { // stop() dipanggil saat loading masih berjalan
          bersihkan();
          return;
        }
        video.srcObject = stream;
        await video.play();
        options.onStatus("ready");
        raf = requestAnimationFrame(loop);
      } catch (error) {
        bersihkan();
        aktif = false;
        options.onStatus("error");
        options.onError(error);
        throw error;
      }
    }

    function stop() {
      if (!aktif && !stream && !landmarker) return;
      aktif = false;
      bersihkan();
      options.onStatus("stopped");
    }

    return {
      start: start,
      stop: stop,
      isActive: function () { return aktif; },
    };
  }

  window.BrowserCamera = {
    create: create,
    isSupported: function () {
      return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    },
  };
})();
