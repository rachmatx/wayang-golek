/* app.js — otak halaman: pegang state, sambungkan semua modul.
 *
 * Aturan main (Rancangan Bab 3.5):
 *  - gestur BARU          -> jalankan pose
 *  - gestur SAMA kamera   -> jangan ulang animasi (kecuali telunjuk: ikuti wrist_x)
 *  - tombol latihan SAMA  -> ulang rangkaian dengan sengaja
 *  - state unknown        -> pose tidak diubah, panel minta tahan pose
 *  - tangan hilang        -> hitung mundur 1 detik, lalu wayang itu kembali netral
 *  - websocket putus      -> wayang diam di pose terakhir, sambung ulang otomatis
 *
 * Dua tangan / dua pemain (bagian "panggung kembar"):
 *  - backend mengirim message.hands[] dengan id tangan yang stabil
 *  - slots.js memutuskan tangan mana pegang wayang ke berapa
 *  - tiap pemain punya wayang, pose, timer dan strip sendiri
 *  - teater (tirai, lampu, babak panggung) tetap satu dan dipicu pemain mana
 *    pun yang beraksi; dialog gestur mengikuti karakter wayang yang beraksi,
 *    dialog suasana tetap milik pemain 1
 */
(function () {
  "use strict";

  const MAX_PEMAIN = 2;

  const DUMMY_CONFIDENCE = {
    telapak_terbuka: 0.93,
    kepalan: 0.90,
    telunjuk: 0.88,
    dua_jari: 0.95,
    jempol: 0.86,
    ok: 0.91,
    netral: 1,
  };

  const NO_HAND_RESET_MS = 1000;
  const stagePresence = InputCore.presence();
  const input = {source: 'live', connection: 'connecting', intent: true, camera: null, tracker: null, modelLoaded: null, hands: [], lastPredictionAt: null, label: gesture => Wayang.labelFor(gesture)};

  let CHARACTERS = {
    gatotkaca: { file: "assets/jatim/wayang-gatotkaca.svg", label: "Gatotkaca", role: "Kesatria berjiwa teguh" },
    semar: { file: "assets/jatim/wayang-semar.svg", label: "Semar", role: "Sang pamong bijaksana" },
    bagong: { file: "assets/jatim/wayang-bagong.svg", label: "Bagong", role: "Sahabat penuh kelakar" },
  };

  const AWAL = ["gatotkaca", "bagong"];

  const app = {
    source: "live",
    jumlah: 1,
    focus: 0,
    ws: null,
    healthTimer: null,
    cameraStreaming: false,
    kameraAktif: true,
    kameraIndex: null,
    kameraMuat: false,
    kameraTersedia: false,
    cameraMode: "server",       // "server" | "browser"
    cameraTouched: false,       // pengguna sudah memilih mode sendiri
    cameraPreference: null,
    browserCamera: null,
    browserLoading: false,
    browserError: "",
    characterLoading: false,
    threshold: 0.6,
    slots: null,
    storySlots: null,
    players: [],
  };

  const $ = function (id) { return document.getElementById(id); };

  document.addEventListener("DOMContentLoaded", boot);

  function buatPemain(index) {
    const container = $("kelir-" + index);
    const pemain = {
      index: index,
      container: container,
      wayang: window.Wayang ? window.Wayang.createPlayer(container, index) : null,
      karakter: AWAL[index] || "gatotkaca",
      loaded: false,
      gesture: null,
      lastGesture: null,
      handPresent: false,
      noHandTimer: null,
      autoTimer: null,
    };
    if (pemain.wayang) {
      pemain.wayang.onFacingChange(function (value) { setFacingLabel(index, value); });
    }
    return pemain;
  }

  async function boot() {
    await loadCharacters();
    buildCharacters();
    Panel.init();
    try { app.cameraPreference = localStorage.getItem("wayang.camera-mode"); } catch (_) {}
    if (app.cameraPreference === "browser") {
      app.cameraMode = "browser";
      app.cameraTouched = true;
      app.kameraAktif = false;
    }
    setInterval(() => { if (!document.hidden) syncInputStatus(); }, 500);
    document.addEventListener('visibilitychange', syncInputStatus);
    document.addEventListener('wayang:stage-open', () => stagePresence.reset());
    Panel.setThreshold(app.threshold);
    app.slots = window.createSlots({ jumlah: 1 });
    app.storySlots = window.createSlots({ jumlah: 1 });
    app.players = [];
    for (let i = 0; i < MAX_PEMAIN; i += 1) app.players.push(buatPemain(i));
    document.addEventListener("wayang:reading", function () {
      stagePresence.reset();
      app.players.forEach(function (pemain) {
        cancelNeutral(pemain);
        cancelAuto(pemain);
        pemain.gesture = null;
        pemain.lastGesture = null;
      });
    });

    Dummy.init({ onGesture: onDummyGesture, onToggle: onDummyToggle });
    Dummy.setJumlah(app.jumlah);
    if (window.Teater) Teater.init({ root: $("panggung"), onKamera: mintaKamera });

    bindPanduan();
    bindKontrol();
    bindKamera();
    connectWS();
    pollHealth();

    await Wayang.loadMap("/api/gesture-map");
    const loading = $("kelir-loading");
    if (loading) loading.remove();
    await muatPemain(app.players[0]);

    buildPanduan();
    buildMiniGuide();
    Dummy.rebuild();
    setFacingLabel(0, app.players[0].wayang ? app.players[0].wayang.facing() : 1);
    document.dispatchEvent(new CustomEvent('wayang:ready', {detail:{stage:performanceStage()}}));
  }

  async function loadCharacters() {
    try {
      const response = await fetch("data/characters.json");
      if (!response.ok) throw new Error("registry HTTP " + response.status);
      const registry = await response.json();
      const parsed = {};
      (registry.characters || []).forEach(function (character) {
        if (!/^[a-z]+$/.test(character.id) || !/^assets\/[a-zA-Z0-9_./-]+\.svg$/.test(character.file)) return;
        parsed[character.id] = character;
      });
      if (AWAL.every(function (id) { return parsed[id]; })) CHARACTERS = parsed;
    } catch (error) {
      console.warn("[wayang] memakai registry karakter bawaan", error);
    }
  }

  function buildCharacters() {
    for (let index = 0; index < MAX_PEMAIN; index += 1) {
      const container = $("kontrol-wayang-" + index);
      if (!container) continue;
      container.textContent = "";
      Object.keys(CHARACTERS).forEach(function (key) {
        const character = CHARACTERS[key];
        const button = document.createElement("button");
        button.type = "button";
        button.className = "character-card" + (key === AWAL[index] ? " aktif" : "");
        button.dataset.wayang = key;
        button.setAttribute("aria-pressed", String(key === AWAL[index]));
        button.setAttribute("aria-label", character.label + ", pemain " + (index + 1));
        const image = document.createElement("img");
        image.src = character.file;
        image.alt = "";
        image.width = 44;
        image.height = 58;
        const copy = document.createElement("span");
        const name = document.createElement("strong");
        name.textContent = character.label;
        const role = document.createElement("small");
        role.textContent = character.role || "";
        copy.append(name, role);
        button.append(image, copy);
        container.appendChild(button);
      });
    }
  }

  function buildMiniGuide() {
    const container = $("gesture-mini");
    if (!container) return;
    const short = { telapak_terbuka: "Telapak", kepalan: "Kepalan", telunjuk: "Telunjuk", dua_jari: "Dua jari", jempol: "Jempol", ok: "OK" };
    const action = {telapak_terbuka: "Sapa penonton", kepalan: "Berhenti & diam", telunjuk: "Jalankan wayang", dua_jari: "Aksen lengan", jempol: "Beri hormat", ok: "Balik arah"};
    container.innerHTML = Wayang.gestures().map(function (gesture, index) {
      return '<button type="button" class="gesture-item" data-guide-gesture="' + gesture.id + '" title="' + escapeHtml(gesture.hint) + '" aria-label="Panduan ' + short[gesture.id] + ': ' + action[gesture.id] + '">' + '<span class="gesture-number">0' + (index + 1) + '</span>' +
        (window.Glif ? Glif.tangan(gesture.id) : "") + '<strong>' + short[gesture.id] + '</strong><small>' + action[gesture.id] + '</small></button>';
    }).join("");
    container.addEventListener("click", function () { $("tombol-panduan").click(); });
  }

  async function muatPemain(pemain, key) {
    if (!pemain.wayang || !pemain.container) return false;
    const karakter = CHARACTERS[key || pemain.karakter] || CHARACTERS.gatotkaca;
    try {
      await pemain.wayang.load(karakter.file, {
        pose: "netral",
        character: karakter.id || key || pemain.karakter,
        facing: pemain.index === 1 ? -1 : 1,
      });
      pemain.loaded = true;
      return true;
    } catch (error) {
      console.error("[wayang] gagal memuat " + karakter.label + " untuk pemain " + (pemain.index + 1) + ":", error);
      if (pemain.index === 0) {
        Panel.setHint("wayang.svg gagal dimuat — jalankan halaman lewat backend (http://127.0.0.1:8000)");
        if (window.Teater && Teater.fail) {
          Teater.fail("wayang gagal dimuat. Jalankan lewat backend lalu muat ulang halaman.");
        }
      }
      return false;
    }
  }

  /* ---------- jumlah wayang di panggung ---------- */
  async function setJumlah(banyak, button) {
    const jumlah = Math.max(1, Math.min(MAX_PEMAIN, Number(banyak) || 1));
    if (jumlah === app.jumlah) return;
    if (app.characterLoading) return;

    app.jumlah = jumlah;
    app.slots.setJumlah(jumlah);
    app.focus = 0;

    const kelir = $("kelir");
    if (kelir) kelir.dataset.jumlah = String(jumlah);

    kontrolPemain(jumlah, button);
    Panel.setJumlah(jumlah);
    Dummy.setJumlah(jumlah);

    if (jumlah === MAX_PEMAIN && !app.players[1].loaded) {
      app.characterLoading = true;
      await muatPemain(app.players[1]);
      app.characterLoading = false;
    }

    for (let i = 0; i < MAX_PEMAIN; i += 1) resetPemain(app.players[i], i >= jumlah);
    stagePresence.reset();
    input.hands = Array(jumlah).fill(null);
    syncInputStatus();
  }

  function kontrolPemain(jumlah, button) {
    const segmen = $("kontrol-jumlah");
    if (segmen && button) {
      Array.prototype.forEach.call(segmen.children, function (child) {
        const aktif = child === button;
        child.classList.toggle("aktif", aktif);
        child.setAttribute("aria-pressed", aktif ? "true" : "false");
      });
    }
    for (let i = 1; i < MAX_PEMAIN; i += 1) {
      const group = $("cast-group-" + i);
      if (group) group.hidden = i >= jumlah;
      const tray = $("kontrol-wayang-" + i);
      const label = $("tray-label-" + i);
      if (tray) tray.hidden = i >= jumlah;
      if (label) label.hidden = i >= jumlah;
      const slot = $("kelir-" + i);
      if (slot) slot.hidden = i >= jumlah;
    }
  }

  /* Panggung berubah jumlah: bersikan state gestur supaya timer lama tidak
   * menimpa wayang yang baru. */
  function resetPemain(pemain, diam) {
    cancelNeutral(pemain);
    cancelAuto(pemain);
    pemain.gesture = null;
    pemain.lastGesture = null;
    pemain.handPresent = false;
    if (!pemain.wayang) return;
    pemain.wayang.applyPose("netral", true);
    pemain.wayang.setWrist(0.5);
    if (diam) {
      setFacingLabel(pemain.index, 1);
      return;
    }
    setStrip(pemain.index, { gesture: null, confidence: 0 });
    if (pemain.index === 0) emitWrist(0.5);
  }


  /* Narrow staging adapter: story choreography never owns the free-input model. */
  function performanceStage() {
    const cancel = function() {
      Dummy.stopMotion();
      document.dispatchEvent(new CustomEvent('wayang:effects-stop'));
      if(window.Teater&&Teater.resetInput)Teater.resetInput();
      app.players.forEach(function(p) {cancelAuto(p);cancelNeutral(p);p.lastGesture=null;});
    };
    function teksLakon(pemain, cue) {
      if (!window.StoryVoice || !cue) return cue && cue.text;
      return window.StoryVoice.line(pemain.karakter, cue.gesture, cue.role, cue.text);
    }
    return {
      snapshot: function() {return {jumlah:app.jumlah,practice:Dummy.isActive(),player:Dummy.player(),players:app.players.map(p=>({x:p.loaded&&p.index<app.jumlah?p.wayang.position():null,facing:p.loaded?p.wayang.facing():(p.index?-1:1)}))};},
      prepare: async function() {
        if(app.characterLoading) throw new Error('Tunggu tokoh selesai dimuat.');
        await setJumlah(2,document.querySelector('[data-jumlah="2"]'));
        if(!app.players.every(p=>p.loaded)) throw new Error('Tokoh kedua gagal dimuat. Coba lagi.');
        cancel();app.storySlots.reset();app.slots.reset();Dummy.setPemain(0);
        if(Teater.resetInput)Teater.resetInput();
        app.players.forEach(function(p,i) {p.wayang.setLane(i);p.wayang.setFacing(i?-1:1);p.wayang.setStageTarget(i?.78:.22);});
        Teater.open();Teater.stopVoice();
      },
      perform: function(cue) {
        const p=app.players[cue.player];cancelAuto(p);cancelNeutral(p);
        if(cue.face) p.wayang.setFacing(cue.face);
        if(Number.isFinite(cue.target)) p.wayang.setStageTarget(cue.target);
        const teks = teksLakon(p, cue);
        if(!cue.manual) activateGesture(p,cue.gesture,.5,'story',1,{dialog:teks,silent:cue.silent});
        else if(Teater.say)Teater.say({player:cue.player,char:p.karakter,text:teks,source:'story'});
        // Scripted bows return through their authored phrase, without wall-clock auto timers.
      },
      say: function(cue){const p=app.players[cue.player];Teater.say({player:cue.player,char:p.karakter,text:teksLakon(p,cue),source:'story'});},
      cancel: cancel,
      syncSource: function(){onSocketStatus(input.connection);},
      freeze: function() {app.players.forEach(p=>{p.wayang.setStageTarget(null);p.wayang.applyPose('kepalan',true);if(p.wayang.cancelCues)p.wayang.cancelCues();p.gesture='kepalan';});},
      neutral: function() {cancel();app.players.forEach(p=>p.wayang.applyPose('netral',true));},
      restore: async function(saved) {
        cancel();
        app.players.forEach(p=>{p.wayang.setLane(null);p.wayang.setStageTarget(null);});
        await setJumlah(saved.jumlah,document.querySelector('[data-jumlah="'+saved.jumlah+'"]'));
        app.players.forEach(function(p,i) {resetPemain(p,i>=saved.jumlah);p.wayang.setFacing(saved.players[i].facing,false);p.wayang.restorePosition(saved.players[i].x);});
        app.slots.reset();app.storySlots.reset();stagePresence.reset();app.focus=0;
        Dummy.setActive(saved.practice);Dummy.setPemain(saved.player);
        if(Teater.resetInput)Teater.resetInput();
      },
    };
  }

  /* ---------- koneksi ---------- */
  function connectWS() {
    const protocol = location.protocol === "https:" ? "wss" : "ws";
    const host = location.host || "localhost:8000";
    app.ws = createWSClient({
      url: protocol + "://" + host + "/ws/predict",
      onMessage: onSocketMessage,
      onStatus: onSocketStatus,
    });
    app.ws.connect();
  }

  function onSocketStatus(status) {
    input.connection = status;
    if (status !== 'connected') {
      input.hands = []; input.lastPredictionAt = null;
      stagePresence.reset();
    }
    syncInputStatus();
    Panel.setConnection(status);
    const ribbon = $("pita-terputus");
    if (app.source === 'dummy' || (window.Lakon&&Lakon.isActive()&&!Lakon.isPlaying())) {
      if (ribbon) ribbon.hidden = true;
      return;
    }
    if (status === "connected") {
      if (ribbon) ribbon.hidden = true;
      document.dispatchEvent(new CustomEvent("wayang:connection", { detail: { state: "connected" } }));
      if (app.source !== "dummy" && !adaGesturAktif()) {
        Panel.setHint("menunggu tangan terdeteksi…");
      }
    } else if (status === "disconnected") {
      if (ribbon) ribbon.hidden = false;
      document.dispatchEvent(new CustomEvent("wayang:connection", { detail: { state: "disconnected" } }));
      if (app.source === "live") {
        Panel.setHint("backend terputus — wayang diam di pose terakhir");
        Panel.setResultState("unknown");
      }
    }
  }

  function adaGesturAktif() {
    return app.players.some(function (pemain) { return pemain.gesture !== null; });
  }

  function onSocketMessage(message) {
    if (!message) return;
    if (message.type === "ack") {
      if (message.command === "set_camera" || message.command === "set_camera_index") {
        ackKamera(message);
      }
      return;
    }
    if (message.type === "pong") return;
    if (app.source === "dummy") return;
    handlePrediction(message);
  }

  /* ---------- pesan prediksi ---------- */
  function handlePrediction(message) {
    if (message.type && message.type !== 'prediction') return;
    // Server menyiarkan hasil kamera server untuk semua koneksi. Jangan
    // campurkan dengan hasil kamera browser milik klien ini.
    const scope = message.scope || "server";
    if (scope !== app.cameraMode) return;
    if (window.Teater && Teater.isReading && Teater.isReading()) return;
    const hands = Array.isArray(message.hands) ? message.hands : [];

    input.camera = message.camera;
    input.modelLoaded = message.model_loaded;
    input.lastPredictionAt = performance.now();
    Panel.setCamera(message.camera, app.kameraAktif);
    Panel.setMeta(message.model, message.camera === true ? message.fps : 0, message.model_loaded);

    const guided=window.Lakon&&Lakon.isPlaying&&Lakon.isPlaying();
    const penugasan = (guided?app.storySlots:app.slots).assign(hands);
    const perSlot = new Map();
    hands.forEach(function (hand, i) {
      const slot = penugasan[i];
      if (slot >= 0 && slot < app.jumlah && !perSlot.has(slot)) perSlot.set(slot, hand);
    });
    input.hands = Array.from({length: app.jumlah}, (_, index) => perSlot.get(index) || null);
    const presenceEvent = stagePresence.update(perSlot.size);
    if (presenceEvent && !(window.Lakon && Lakon.isActive())) document.dispatchEvent(new CustomEvent(presenceEvent, {detail: {count: perSlot.size}}));
    syncInputStatus();

    Panel.setLandmarks(hands.map(function (hand, i) {
      const slot = penugasan[i];
      return { index: slot >= 0 ? slot : i % MAX_PEMAIN, landmarks: hand.landmarks };
    }));

    for (let i = 0; i < app.jumlah; i += 1) {
      prosesTangan(app.players[i], perSlot.get(i) || null, message);
    }

    Panel.setFocus(app.focus);
    laporkanFokus(hands, perSlot);
  }

  function prosesTangan(pemain, hand, message) {
    if (window.Teater && Teater.isReading && Teater.isReading()) return;
    const index = pemain.index;
    if (window.Lakon && (!Lakon.allowInput(index,'live') || (!hand && Lakon.isActive()))) return;

    if (!hand) {
      pemain.handPresent = false;
      setStrip(index, { gesture: null, confidence: 0 });
      scheduleNeutral(pemain);
      return;
    }

    cancelNeutral(pemain);
    pemain.handPresent = true;
    setStrip(index, { confidence: hand.confidence });

    if (hand.state !== "ok" || !hand.gesture) {
      if (message.model_loaded === false) {
        Panel.setHint("model P2 belum terpasang — backend kirim state unknown");
      } else if (message.camera === false) {
        Panel.setHint("kamera tidak tersedia — coba mode dummy (tombol D)");
      } else {
        Panel.setHint("pemain " + (index + 1) + " ragu — tahan pose tangan sebentar");
      }
      return;
    }

    const sama = hand.gesture === pemain.lastGesture;
    pemain.lastGesture = hand.gesture;
    if (sama) {
      // Gestur sama: jangan mulai ulang animasi. Dibandingkan dengan gestur
      // terakhir dari kamera (bukan pose aktif) supaya pose auto seperti
      // jempol tidak terpicu lagi tepat setelah kembali netral.
      if (hand.gesture === "telunjuk") {
        pemain.wayang.setWrist(hand.wrist_x);
        if (index === 0) emitWrist(hand.wrist_x);
      }
      return;
    }

    app.focus = index;
    activateGesture(pemain, hand.gesture, hand.wrist_x, "live", hand.confidence);
  }

  /* Kartu "Hasil Bacaan" mengikuti pemain yang terakhir beraksi. */
  function laporkanFokus(hands, perSlot) {
    const fokus = perSlot.get(app.focus) || null;

    if (!hands.length) {
      Panel.setResultState("no_hand");
      Panel.setTop3([]);
      Panel.setConfidence(0);
      Panel.setHint("tidak ada tangan terdeteksi");
      return;
    }
    if (!fokus) {
      Panel.setResultState("no_hand");
      return;
    }
    Panel.setResultState(fokus.state);
    Panel.setConfidence(fokus.confidence);
    if (Array.isArray(fokus.top3)) Panel.setTop3(fokus.top3);
    if (fokus.state === "ok") Panel.setGestureLabel(fokus.gesture);
  }

  /* ---------- gestur -> pose ---------- */
  function activateGesture(pemain, gesture, wrist, source, confidence, narrative) {
    if (window.Teater && Teater.isReading && Teater.isReading()) return;
    const index = pemain.index;
    const from = source || app.source;
    if (window.Lakon && !Lakon.allowInput(index,from)) return;
    cancelAuto(pemain);

    if (gesture === "netral") {
      pemain.gesture = "netral";
      pemain.wayang.applyPose("netral", true);
      pemain.wayang.setWrist(0.5);
      if (index === 0) emitWrist(0.5);
      setStrip(index, { gesture: "netral", confidence: confidence });
      emitGesture(gesture, from, confidence, index, pemain.karakter, narrative);
      return;
    }

    const pose = Wayang.poseFor(gesture);
    if (pose.mode === "toggle") {
      pemain.wayang.toggleFacing();
      pemain.wayang.applyPose(gesture, (from === 'dummy' || from === 'story'));
    } else {
      pemain.wayang.applyPose(gesture, (from === 'dummy' || from === 'story') && gesture !== 'telunjuk');
    }

    const nilaiWrist = gesture === "telunjuk" ? wrist : 0.5;
    pemain.wayang.setWrist(nilaiWrist);
    if (index === 0) emitWrist(nilaiWrist);

    if (pose.mode === "auto" && from !== "story" && !(window.Lakon && Lakon.isActive())) {
      pemain.autoTimer = setTimeout(function () {
        pemain.autoTimer = null;
        if (pemain.gesture === gesture) {
          if (index === app.focus) {
            Panel.setConfidence(0);
            Panel.setTop3([]);
          }
          activateGesture(pemain, "netral", 0.5, from, 0);
          return;
        }
      }, pose.resetMs || 1000);
    }

    pemain.gesture = gesture;
    setStrip(index, { gesture: gesture, confidence: confidence });
    if (index === app.focus) Panel.setGestureLabel(gesture);
    emitGesture(gesture, from, confidence, index, pemain.karakter, narrative);
  }

  function emitGesture(gesture, source, confidence, player, character, narrative) {
    document.dispatchEvent(new CustomEvent("wayang:gesture", {
      detail: {
        dialog: narrative&&narrative.dialog,
        silent: narrative&&narrative.silent,
        gesture: gesture,
        source: source || app.source,
        confidence: Number(confidence) || 0,
        player: player,
        character: character || null,
      },
    }));
  }

  /* Sorot telunjuk cuma satu berkas, jadi ikut pemain 1. */
  function emitWrist(x) {
    const value = Number(x);
    if (!Number.isFinite(value)) return;
    document.dispatchEvent(new CustomEvent("wayang:wrist", { detail: { x: value } }));
  }

  function scheduleNeutral(pemain) {
    if (pemain.noHandTimer) return;
    pemain.noHandTimer = setTimeout(function () {
      pemain.noHandTimer = null;
      pemain.lastGesture = null;
      if (pemain.gesture !== "netral") activateGesture(pemain, "netral", 0.5, "live", 0);
    }, NO_HAND_RESET_MS);
  }

  function cancelNeutral(pemain) {
    if (pemain.noHandTimer) {
      clearTimeout(pemain.noHandTimer);
      pemain.noHandTimer = null;
    }
  }

  function cancelAuto(pemain) {
    if (pemain.autoTimer) {
      clearTimeout(pemain.autoTimer);
      pemain.autoTimer = null;
    }
  }

  /* ---------- mode dummy ---------- */
  function onDummyGesture(payload) {
    if (window.Teater && Teater.isReading && Teater.isReading()) return;
    const gesture = payload.gesture;
    const pemain = app.players[payload.player] || app.players[0];
    if (!gesture || !pemain.wayang || !pemain.loaded) return;
    if (window.Lakon && !Lakon.allowInput(pemain.index,"dummy")) return;

    Panel.setLandmarks([]);
    Panel.setFocus(pemain.index);
    Panel.setResultState("ok");
    Panel.setMeta("dummy", 0, true);
    Panel.setTop3([[gesture === "netral" ? "netral" : gesture, 1]]);
    const confidence = gesture === "netral" ? 1 : (DUMMY_CONFIDENCE[gesture] || 0.9);
    Panel.setConfidence(confidence);
    Panel.setHint("mode latihan — gestur dari tombol, bukan kamera");

    app.focus = pemain.index;
    activateGesture(pemain, gesture, payload.wrist, "dummy", confidence);
  }

  function onDummyToggle(active) {
    app.source = active ? "dummy" : "live";
    input.source = app.source;
    input.hands = [];
    input.lastPredictionAt = null;
    if(app.slots)app.slots.reset();
    if(app.storySlots)app.storySlots.reset();
    stagePresence.reset();
    syncInputStatus();
    app.players.forEach(function (pemain) { pemain.lastGesture = null; });
    if (active) Panel.setMeta("dummy", 0, true);
    const badge = $("panggung-badge");
    if (badge) badge.hidden = !active;
    const tombol = $("kontrol-dummy");
    if (tombol) tombol.textContent = active ? "Keluar mode latihan" : "Mode latihan (D)";

    if (active) {
      if (window.Teater) Teater.open();
      /* Jangan biarkan timer "tangan hilang" dari mode live mereset pose
       * dummy yang baru dipilih. */
      app.players.forEach(function (pemain) {
        cancelNeutral(pemain);
        cancelAuto(pemain);
      });
      Panel.setHint("mode latihan — pilih gestur lewat tombol atau angka 1–6");
    } else {
      app.players.forEach(cancelNeutral);
      Panel.setHint("menunggu data prediksi…");
    }
    onSocketStatus(input.connection);
  }

  function syncInputStatus() {
    input.intent = app.kameraAktif;
    if (Panel.setInputStatus) {
      const feedback=InputCore.status(input, performance.now());
      if(window.Lakon&&Lakon.isPlaying&&Lakon.isPlaying()&&feedback.state==='accepted')feedback.hint='P1: '+Wayang.labelFor((input.hands[0]||{}).gesture)+' · P2 membalas otomatis.';
      Panel.setInputStatus(feedback);
    }
  }

  /* ---------- UI ---------- */
  function setStrip(index, data) {
    Panel.setStrip(index, data);
  }

  function setFacingLabel(index, facing) {
    const node = $("panggung-arah-" + index);
    if (node) {
      const teks = facing < 0 ? "kiri" : "kanan";
      node.textContent = teks;
      node.setAttribute("aria-label", "menghadap " + teks);
    }
    if (index !== 0) return;
    const stage = $("panggung");
    if (stage) stage.dataset.arah = facing < 0 ? "kiri" : "kanan";
  }

  function bindPanduan() {
    buildPanduan();
  }

  function buildPanduan() {
    const wrap = $("panduan-isi");
    if (!wrap) return;
    const items = Wayang.gestures();
    wrap.innerHTML = items.map(function (item, index) {
      return (
        '<div class="panduan-item">' +
          (window.Glif ? window.Glif.tangan(item.id) : "") +
          '<span class="panduan-kunci">' + (index + 1) + "</span>" +
          '<div class="panduan-teks">' +
            "<strong>" + escapeHtml(item.label) + "</strong>" +
            "<span>" + escapeHtml(item.hint || "") + "</span>" +
          "</div>" +
        "</div>"
      );
    }).join("");
  }

  function bindKontrol() {
    const jumlahSegmen = $("kontrol-jumlah");
    if (jumlahSegmen) {
      jumlahSegmen.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-jumlah]");
        if (!button || button.disabled) return;
        setJumlah(Number.parseInt(button.dataset.jumlah, 10), button);
      });
    }

    for (let i = 0; i < MAX_PEMAIN; i += 1) bindTrayPemain(i);

    const segmen = $("kontrol-model");
    if (segmen) {
      segmen.addEventListener("click", function (event) {
        const button = event.target.closest("button[data-model]");
        if (!button || button.disabled) return;
        Array.prototype.forEach.call(segmen.children, function (child) {
          child.classList.toggle("aktif", child === button);
        });
        if (app.ws) app.ws.send({ command: "set_model", model: button.dataset.model });
      });
    }

    const ambang = $("kontrol-ambang");
    if (ambang) {
      ambang.addEventListener("input", function () {
        const value = Number.parseFloat(ambang.value);
        app.threshold = value;
        Panel.setThreshold(value);
        const output = $("kontrol-ambang-nilai");
        if (output) output.textContent = value.toFixed(2).replace(".", ",");
        if (app.ws) app.ws.send({ command: "set_threshold", value: value });
      });
    }

    const dummy = $("kontrol-dummy");
    if (dummy) {
      dummy.addEventListener("click", function () { Dummy.toggle(); });
    }
  }

  function bindTrayPemain(index) {
    const tray = $("kontrol-wayang-" + index);
    if (!tray) return;
    tray.addEventListener("click", function (event) {
      const button = event.target.closest("button[data-wayang]");
      if (!button || button.disabled) return;
      selectCharacter(index, button.dataset.wayang, button);
    });
  }

  async function selectCharacter(index, key, button) {
    const karakter = CHARACTERS[key];
    const pemain = app.players[index];
    if (!karakter || !pemain || key === pemain.karakter || app.characterLoading) return;
    if (window.Teater && Teater.isBusy && Teater.isBusy()) return;

    if(pemain.wayang.cancelCues)pemain.wayang.cancelCues();
    document.dispatchEvent(new CustomEvent('wayang:effects-stop'));
    app.characterLoading = true;
    const castButtons = document.querySelectorAll(".kontrol-wayang button");
    castButtons.forEach(function (item) { item.disabled = true; });
    $("kelir").setAttribute("aria-busy", "true");
    const teater = window.Teater;
    if (teater && teater.stopVoice) teater.stopVoice();
    const state = teater && teater.state ? teater.state() : "live";
    const tampil = state === "live" || state === "jeda";
    const lama = pemain.karakter;
    /* Hanya pemain 1 yang punya narasi dalang (keluar-masuk panggung, balon,
     * suara, warna lampu): pemain 2 cukup ganti kulit wayang. */
    const dalang = index === 0 && teater;

    try {
      if (dalang && tampil && teater.exitCharacter) await teater.exitCharacter();
      const sukses = await muatPemain(pemain, key);
      if (!sukses) throw new Error("gagal memuat " + karakter.file);
      pemain.karakter = key;
      resetPemain(pemain, false);
      markTray(index, button);
      if (dalang) teater.setCharacter(key);
      document.dispatchEvent(new CustomEvent("wayang:character", { detail: { character: key, player: index } }));
    } catch (error) {
      console.error("[wayang] gagal memuat " + karakter.label + ":", error);
      Panel.setHint("wayang " + karakter.label + " gagal dimuat");
      await muatPemain(pemain, lama);
      if (dalang) teater.setCharacter(lama);
    } finally {
      if (dalang && tampil && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        await new Promise(function (resolve) { setTimeout(resolve, 900); });
      }
      app.characterLoading = false;
      castButtons.forEach(function (item) { item.disabled = false; });
      $("kelir").setAttribute("aria-busy", "false");
    }
  }

  function markTray(index, button) {
    if (!button || !button.parentNode) return;
    Array.prototype.forEach.call(button.parentNode.children, function (child) {
      child.classList.toggle("aktif", child === button);
      child.setAttribute("aria-pressed", String(child === button));
    });
  }

  /* ---------- kesehatan backend + gambar kamera ---------- */
  function bindKamera() {
    const img = $("video-feed");
    if (img) {
      img.addEventListener("error", function () {
        // Siaran MJPEG berhenti / kamera mati: tampilkan gambar pengganti.
        app.cameraStreaming = false;
        img.src = "assets/kamera-off.svg";
      });
    }

    const pilih = $("kontrol-kamera");
    if (pilih) {
      pilih.addEventListener("change", function () {
        const index = Number.parseInt(pilih.value, 10);
        if (Number.isNaN(index)) return;
        kirim({ command: "set_camera_index", index: index });
        // Memilih sumber = niat memakainya: kamera yang tadi dimatikan ikut
        // dinyalakan lagi lewat perintah kedua.
        if (!app.kameraAktif) kirim({ command: "set_camera", on: true });
      });
    }
    const segar = $("kontrol-kamera-segar");
    if (segar) segar.addEventListener("click", function () { muatKamera(true); });

    const browser = $("kontrol-kamera-browser");
    if (browser) browser.addEventListener("click", function () {
      if (app.browserCamera && app.browserCamera.isActive()) matikanKameraBrowser();
      else nyalakanKameraBrowser();
    });
    const server = $("kontrol-kamera-server");
    if (server) server.addEventListener("click", kembaliKeKameraServer);
    const mulai = $("start-browser-camera");
    if (mulai) mulai.addEventListener("click", function () {
      if (app.browserCamera && app.browserCamera.isActive()) matikanKameraBrowser();
      else nyalakanKameraBrowser();
    });

    updateKameraUI();
    muatKamera(false);
  }

  function kirim(payload) {
    const terkirim = app.ws ? app.ws.send(payload) : false;
    if (!terkirim) Panel.setHint("dalang terputus — perintah tidak sampai ke backend");
    return terkirim;
  }

  /* Daftar kamera diisi dari /api/cameras. Pemindaian pertama bisa beberapa
   * detik, jadi kontrol dikunci selama permintaan berjalan. */
  async function muatKamera(paksa) {
    const pilih = $("kontrol-kamera");
    const segar = $("kontrol-kamera-segar");
    if (!pilih || app.kameraMuat) return;
    app.kameraMuat = true;
    pilih.disabled = true;
    if (segar) segar.disabled = true;
    try {
      const response = await fetch("/api/cameras" + (paksa ? "?refresh=1" : ""), { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      isiKamera(data.kameras || [], data.aktif && data.aktif.index);
    } catch (error) {
      app.kameraTersedia = false;
      pilih.innerHTML = '<option value="">daftar kamera tidak tersedia</option>';
    } finally {
      app.kameraMuat = false;
      if (segar) segar.disabled = false;
      updateKameraUI();
    }
  }

  function isiKamera(daftar, indexAktif) {
    const pilih = $("kontrol-kamera");
    if (!pilih) return;
    const aktif = indexAktif === undefined || indexAktif === null ? app.kameraIndex : indexAktif;
    if (aktif !== undefined && aktif !== null) app.kameraIndex = Number(aktif);
    app.kameraTersedia = daftar.length > 0;
    if (!daftar.length) {
      pilih.innerHTML = '<option value="">tidak ada kamera terdeteksi</option>';
      pilih.disabled = true;
      return;
    }
    pilih.innerHTML = daftar.map(function (item) {
      const jadi = Number(item.index) === Number(aktif);
      return '<option value="' + item.index + '"' + (item.tersedia ? "" : " disabled") +
        (jadi ? " selected" : "") + ">" + escapeHtml(item.label) + "</option>";
    }).join("");
    pilih.disabled = false;
    pilih.title = "Ganti sumber kamera tanpa menjalankan ulang backend";
  }

  /* ---------- kamera browser (deteksi di perangkat pengunjung) ---------- */
  function simpanCameraMode(mode) {
    app.cameraTouched = true;
    app.cameraPreference = mode;
    try { localStorage.setItem("wayang.camera-mode", mode); } catch (_) {}
  }

  function updateKameraUI() {
    const browser = app.cameraMode === "browser";
    const aktif = browser && app.browserCamera && app.browserCamera.isActive();
    const img = $("video-feed");
    const video = $("browser-video");
    // Sebelum izin diberikan, tetap tunjukkan placeholder, bukan video kosong.
    if (img) img.hidden = browser && aktif;
    if (video) video.hidden = !(browser && aktif);
    const pilih = $("kontrol-kamera");
    const segar = $("kontrol-kamera-segar");
    if (pilih) pilih.disabled = browser || app.kameraMuat || !app.kameraTersedia;
    if (segar) segar.disabled = browser;
    const tombol = $("kontrol-kamera-browser");
    if (tombol) {
      tombol.textContent = aktif ? "Matikan kamera browser" : "Pakai kamera saya";
      tombol.setAttribute("aria-pressed", String(aktif));
    }
    const server = $("kontrol-kamera-server");
    if (server) server.hidden = !browser;
    const mulai = $("start-browser-camera");
    if (mulai) mulai.textContent = aktif ? "Matikan kamera browser" : "Pakai kamera saya";
  }

  function clearHands() {
    input.hands = [];
    input.lastPredictionAt = null;
    stagePresence.reset();
    syncInputStatus();
  }

  async function nyalakanKameraBrowser() {
    if (app.browserLoading) return;
    if (!window.BrowserCamera || !window.BrowserCamera.isSupported()) {
      Panel.setHint("kamera browser tidak tersedia — buka lewat HTTPS atau localhost");
      return;
    }
    app.browserLoading = true;
    app.browserError = "";
    app.cameraMode = "browser";
    simpanCameraMode("browser");
    updateKameraUI();
    // Lepas webcam server supaya tidak menyita CPU/device secara sia-sia.
    if (app.ws) app.ws.send({ command: "set_camera", on: false });
    Panel.setHint("menyiapkan kamera browser…");
    if (!app.browserCamera) {
      app.browserCamera = window.BrowserCamera.create({
        video: $("browser-video"),
        onLandmarks: function (payload) {
          if (app.cameraMode !== "browser" || !app.ws) return;
          app.ws.send({
            command: "browser_landmarks",
            hands: payload.hands,
            width: payload.width,
            height: payload.height,
          });
        },
        onStatus: function () {},
        onError: function (error) {
          app.browserError = "kamera browser: " +
            (error && error.message ? error.message : error);
          Panel.setHint(app.browserError);
        },
      });
    }
    try {
      await app.browserCamera.start();
      app.kameraAktif = true;
      input.intent = true;
      input.camera = true;
      clearHands();
      Panel.setCamera(true, true);
      if (window.Teater) Teater.setCamera(true);
      Panel.setHint("kamera browser aktif — tunjukkan gestur");
    } catch (error) {
      if (!app.browserError) {
        app.browserError = "kamera browser: " +
          (error && error.message ? error.message : error);
      }
      app.kameraAktif = false;
      input.camera = false;
      Panel.setCamera(false, false);
      if (window.Teater) Teater.setCamera(false);
      Panel.setHint(app.browserError);
    } finally {
      app.browserLoading = false;
      updateKameraUI();
    }
  }

  function matikanKameraBrowser() {
    app.browserError = "";
    simpanCameraMode("browser");
    if (app.browserCamera) app.browserCamera.stop();
    app.kameraAktif = false;
    input.intent = false;
    input.camera = false;
    clearHands();
    Panel.setCamera(false, false);
    if (window.Teater) Teater.setCamera(false);
    if (app.ws) app.ws.send({ command: "browser_reset" });
    Panel.setHint("kamera browser dimatikan");
    updateKameraUI();
  }

  function kembaliKeKameraServer() {
    if (app.browserCamera && app.browserCamera.isActive()) matikanKameraBrowser();
    app.browserError = "";
    simpanCameraMode("server");
    app.cameraMode = "server";
    app.cameraStreaming = false;
    const img = $("video-feed");
    if (img) img.src = "assets/kamera-off.svg";
    Panel.setCamera(null, app.kameraAktif);
    updateKameraUI();
    kirim({ command: "set_camera", on: true });
    Panel.setHint("kembali ke kamera server");
  }

  function mintaKamera(hidup) {
    if (app.cameraMode === "browser") {
      if (hidup && !(app.browserCamera && app.browserCamera.isActive())) {
        nyalakanKameraBrowser();
      } else if (!hidup && app.browserCamera && app.browserCamera.isActive()) {
        matikanKameraBrowser();
      }
      return;
    }
    simpanCameraMode("server");
    const terkirim = kirim({ command: "set_camera", on: hidup });
    /* Kalau tidak ada koneksi, jangan biarkan tombol menempel di state lama.
     * Terhubung lagi, health poll (4 detik) menulis ulang state yang benar. */
    if (!terkirim && window.Teater) Teater.setCamera(hidup);
  }

  function ackKamera(message) {
    // Saat kamera browser aktif, balasan perintah kamera server tidak boleh
    // menimpa status kamera pengunjung.
    if (app.cameraMode !== "server") return;
    if (message.command === "set_camera") {
      const hidup = Boolean(message.on);
      if (window.Teater) Teater.setCamera(hidup);
      app.kameraAktif = hidup;
      input.intent = hidup;
      if (!hidup) input.camera = false;
      else if (message.ok === false) input.camera = false;
      else input.camera = null;
      input.hands = []; input.lastPredictionAt = null;
      stagePresence.reset(); syncInputStatus();
      Panel.setCamera(input.camera, hidup);
      if (!hidup) Panel.setHint("kamera dimatikan — perangkat bebas dipakai aplikasi lain");
      else if (message.ok === false) Panel.setHint("kamera tidak bisa dibuka — coba sumber lain di Pengaturan");
      else Panel.setHint("kamera dinyalakan");
      muatKamera(false);
      return;
    }
    if (message.ok === false) {
      Panel.setHint("kamera " + message.index + " tidak bisa dipakai — tetap di kamera " + message.terpakai);
    } else {
      Panel.setHint("sumber kamera diganti ke " + message.index);
    }
    app.kameraIndex = Number(message.terpakai);
    muatKamera(true);
  }

  async function pollHealth() {
    try {
      const response = await fetch("/api/health", { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const data = await response.json();
      applyHealth(data);
    } catch (error) {
      Panel.setCamera(null);
      input.camera = null; syncInputStatus();
    }
    clearTimeout(app.healthTimer);
    app.healthTimer = setTimeout(pollHealth, 4000);
  }

  function applyHealth(data) {
    input.modelLoaded = data.model_loaded;
    input.tracker = data.components && data.components.mediapipe;

    /* Di hosting tanpa webcam, kamera browser adalah mode awal. Izin kamera
     * tetap diminta lewat klik "Pakai kamera saya" (aturan browser). */
    if (!app.cameraTouched && !app.cameraPreference && app.cameraMode === "server") {
      if (data.camera_disabled === true) {
        app.cameraMode = "browser";
        app.kameraAktif = false;
        app.cameraStreaming = false;
        const img = $("video-feed");
        if (img) img.src = "assets/kamera-off.svg";
        Panel.setCamera(null, false);
        if (window.Teater) Teater.setCamera(false);
        updateKameraUI();
        Panel.setHint("kamera browser siap — klik “Pakai kamera saya” untuk mengizinkan kamera");
      }
    }

    if (app.cameraMode === "browser") {
      // Kamera server tidak dipakai; gambar dan statusnya berasal dari browser.
      if (data.model_loaded === false) {
        Panel.setHint("model P2 belum terpasang — backend jalan tanpa model");
      } else if (app.browserError) {
        Panel.setHint(app.browserError);
      } else if (!app.browserLoading && !(app.browserCamera && app.browserCamera.isActive())) {
        Panel.setHint("kamera browser siap — klik “Pakai kamera saya” untuk mengizinkan kamera");
      }
      return;
    }
    input.camera = data.camera;
    Panel.setCamera(data.camera, data.camera_aktif !== false);
    const img = $("video-feed");
    if (!img) return;

    /* camera_aktif = niat user (tombol), camera = kenyataan (device kebuka).
     * Tombol ikut niat supaya gagal buka tidak membalik state tombol. */
    const niat = data.camera_aktif !== false;
    if (niat !== app.kameraAktif) {
      app.kameraAktif = niat;
      if (window.Teater) Teater.setCamera(niat);
    }
    syncInputStatus();
    const index = Number(data.camera_index);
    if (Number.isFinite(index) && index !== app.kameraIndex) {
      app.kameraIndex = index;
      muatKamera(false);
    }

    if (data.camera === true && !app.cameraStreaming) {
      app.cameraStreaming = true;
      img.src = "/video_feed?t=" + Date.now();
    } else if (data.camera !== true && app.cameraStreaming) {
      app.cameraStreaming = false;
      img.src = "assets/kamera-off.svg";
    }

    const models = (data.components && data.components.models) || [];
    const rfButton = document.querySelector('#kontrol-model button[data-model="rf"]');
    if (rfButton && models.length) {
      rfButton.disabled = models.indexOf("rf") === -1;
      rfButton.title = rfButton.disabled ? "model RF belum ada di folder models/" : "";
    }

    if (data.camera === false && data.camera_aktif !== false && window.BrowserCamera &&
        window.BrowserCamera.isSupported()) {
      Panel.setHint("kamera server tidak tersedia — pakai kamera browser lewat tombol “Pakai kamera saya”");
    }
    if (data.model_loaded === false && app.source === "live") {
      Panel.setHint("model P2 belum terpasang — backend jalan tanpa model, coba mode latihan (D)");
    }
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }
})();
