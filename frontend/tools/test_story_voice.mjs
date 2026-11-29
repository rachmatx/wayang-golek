/* test_story_voice.mjs — dialog lakon memakai rekaman manual yang sudah ada. */
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const req = createRequire(import.meta.url);

globalThis.window = {};
delete req.cache[req.resolve(join(root, "js", "dialog_audio.js"))];
delete req.cache[req.resolve(join(root, "js", "story_audio.js"))];
delete req.cache[req.resolve(join(root, "js", "story_voice.js"))];
req(join(root, "js", "dialog_audio.js"));
req(join(root, "js", "story_audio.js"));
req(join(root, "js", "story_voice.js"));
const StoryVoice = globalThis.window.StoryVoice;
const DialogAudio = globalThis.window.DialogAudio;

// Empat tokoh dengan koleksi rekaman manual; Semar/Bagong punya peta lakon
// sendiri (lakon-*.mp3) dan diuji terpisah.
const BERKAS = ["klasik", "arjuna", "gatotkaca", "cepot"];

test("lakon memakai rekaman gestur untuk tokoh yang punya suara", function () {
  for (const karakter of BERKAS) {
    for (const peran of ["lead", "reply"]) {
      const kalimat = StoryVoice.line(karakter, "telapak_terbuka", peran, "cadangan");
      assert.notEqual(kalimat, "cadangan", `${karakter}/${peran} tidak dipetakan`);
      const berkas = DialogAudio[karakter][kalimat];
      assert.match(berkas, new RegExp(`gestur-telapak_terbuka-${peran === "reply" ? 2 : 1}\\.mp3$`));
      assert.equal(existsSync(join(root, "assets", "audio", berkas)), true, `${berkas} tidak ada`);
    }
  }
});

test("giliran berbeda memakai nomor berkas berbeda", function () {
  const lead = StoryVoice.line("gatotkaca", "jempol", "lead", "");
  const reply = StoryVoice.line("gatotkaca", "jempol", "reply", "");
  assert.notEqual(lead, reply);
  assert.equal(DialogAudio.gatotkaca[lead], "dialog/gatotkaca/gestur-jempol-1.mp3");
  assert.equal(DialogAudio.gatotkaca[reply], "dialog/gatotkaca/gestur-jempol-2.mp3");
});

test("Semar dan Bagong punya rekaman untuk 18 baris lakon", function () {
  for (const karakter of ["semar", "bagong"]) {
    assert.ok(DialogAudio[karakter], `${karakter} belum punya peta audio`);
    const entri = Object.entries(DialogAudio[karakter]);
    assert.equal(entri.length, 18, `${karakter} harusnya punya 18 baris`);
    for (const [kalimat, berkas] of entri) {
      assert.equal(existsSync(join(root, "assets", "audio", berkas)), true, `${berkas} tidak ada`);
      assert.equal(StoryVoice.line(karakter, "gestur_tidak_ada", "lead", kalimat), kalimat);
    }
  }
});

test("gestur tak dikenal jatuh ke naskah asli", function () {
  assert.equal(StoryVoice.line("gatotkaca", "tidak_ada", "lead", "naskah"), "naskah");
  assert.equal(StoryVoice.line("semar", "", "lead", "naskah"), "naskah");
});

test("app.js dan index.html menyambungkan pemetaan lakon", function () {
  const app = readFileSync(join(root, "js", "app.js"), "utf8");
  const html = readFileSync(join(root, "index.html"), "utf8");
  assert.match(app, /StoryVoice\.line\(/, "app.js tidak memakai pemetaan lakon");
  assert.match(app, /teksLakon\(p, cue\)/, "teks balon tidak diganti");
  const peta = html.indexOf("js/story_audio.js");
  const skrip = html.indexOf("js/story_voice.js");
  assert.ok(peta > 0, "story_audio.js tidak dimuat");
  assert.ok(skrip > 0, "story_voice.js tidak dimuat");
  assert.ok(peta < skrip, "story_audio.js harus dimuat sebelum story_voice.js");
  assert.ok(skrip < html.indexOf("js/app.js"), "story_voice.js harus dimuat sebelum app.js");
});
