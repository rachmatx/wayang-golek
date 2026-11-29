/* story_voice.js — dialog lakon memakai rekaman yang sudah ada.
 *
 * Naskah lakon memang baru, jadi tidak punya berkas MP3 sendiri. Untuk tokoh
 * yang punya koleksi rekaman, setiap giliran dipetakan ke baris manual dengan
 * gestur dan nomor giliran yang sama. Teks balon ikut diganti supaya caption
 * selalu sama dengan suara yang diputar. Tokoh tanpa rekaman (Semar, Bagong)
 * tetap memakai TTS perangkat sesuai keputusan lama repositori.
 */
(function () {
  "use strict";

  function line(karakter, gesture, role, fallback) {
    const peta = window.DialogAudio && window.DialogAudio[karakter];
    if (!peta || !karakter || !gesture) return fallback;
    const urutan = role === "reply" ? "2" : "1";
    const berkas = "dialog/" + karakter + "/gestur-" + gesture + "-" + urutan + ".mp3";
    for (const kalimat in peta) {
      if (peta[kalimat] === berkas) return kalimat;
    }
    return fallback;
  }

  window.StoryVoice = { line: line };
})();
