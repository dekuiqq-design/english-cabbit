import { GoogleGenAI } from "https://esm.sh/@google/genai@3.11.0";
import { pickRandom } from "./topics.js";

const DURATIONS = [10, 15, 20];   // session length options, minutes
const DURATION_KEY = "eb_duration";
const RECENT_KEY = "eb_recent_topics";
const RECENT_TOPICS = 60;   // topics you talked about in the last 60 sessions are not offered again
const WRAP_UP_AT = 15;        // seconds left when the partner starts wrapping up
const MAX_OVERTIME = 12;      // let the partner (or you) finish the last sentence
const STORE_KEY = "eb_sessions_v1";
const PROFILE_KEY = "eb_profile_v1";
const INTERVIEW_KEY = "eb_interview_v1";
const PASS_KEY = "eb_passcode";
const PARTNER_KEY = "eb_partner_v1";
const USAGE_KEY = "eb_text_usage";
const DAILY_TEXT_LIMIT = 20;  // Gemini free tier: requests per day for the summary model (resets at midnight Pacific time)
const TEXT_PATHS = ["/api/summary", "/api/translate", "/api/persona"];
const LEARNED_AFTER = 3;      // a phrase counts as learned after you use it in 3 sessions

const MSG_KICKOFF = "[The session has started. Greet the learner briefly and open the conversation.]";
const MSG_RESUME = "[The learner paused the session for a moment and is back now. Welcome them back in a few words and continue where you left off.]";
const MSG_WRAP = "[The session is almost over. In your next turn, react briefly to what the learner just said, then say a warm goodbye in one short sentence. Do not ask a new question.]";

/* ---------------- helpers ---------------- */

const $ = (id) => document.getElementById(id);
let currentScreen = "home";

const TAB_SCREENS = ["home", "phrases", "progress", "archive"];

function show(name) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  $(`screen-${name}`).classList.add("active");
  currentScreen = name;
  // Bottom tab bar: visible only on the four root sections, like an iOS tab bar.
  const isTab = TAB_SCREENS.includes(name);
  document.body.classList.toggle("with-tabbar", isTab);
  document.querySelectorAll(".tab").forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle("active", on);
    t.setAttribute("aria-current", on ? "page" : "false");
  });
  if (name === "home") { renderHomeStats(); renderQuota(); }
}

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 4000);
}

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function friendlyError(err) {
  const m = String(err?.message || err || "");
  if (err?.name === "NotAllowedError") return "Microphone access is blocked. Allow it in your browser settings.";
  if (/50[234]|UNAVAILABLE|high demand|overloaded|timed out/i.test(m)) return "Gemini is overloaded right now. Your session is saved — the summary will retry automatically, or tap Generate summary in a minute.";
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(m)) return "The free Gemini limit is reached for now. Your session is saved — generate the summary later.";
  if (/GEMINI_API_KEY/.test(m)) return "GEMINI_API_KEY is missing in Vercel settings.";
  if (/Passcode/i.test(m)) return "Passcode required.";
  return m ? `Something went wrong: ${m.slice(0, 140)}` : "Something went wrong.";
}

async function api(path, body) {
  const headers = { "Content-Type": "application/json" };
  const pass = localStorage.getItem(PASS_KEY);
  if (pass) headers["x-app-passcode"] = pass;
  const r = await fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
  if (r.status === 401) {
    const p = window.prompt("Enter your app passcode");
    if (p) {
      localStorage.setItem(PASS_KEY, p.trim());
      return api(path, body);
    }
    throw new Error("Passcode required");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Request failed (${r.status})`);
  if (TEXT_PATHS.includes(path)) countTextRequest();
  return data;
}

function b64FromBuffer(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

function bufferFromB64(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

const clean = (s) => s.replace(/\s+/g, " ").trim();
const normText = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
const isRealFix = (said, better) => normText(said) && normText(better) && normText(said) !== normText(better);
const norm = (s) => clean(String(s || "")).toLowerCase();
const wordCount = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const fmtTime = (sec) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
const fmtDate = (iso) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------------- daily limit (counted on this phone) ---------------- */

// Gemini's daily limits reset at midnight Pacific time.
const ptDay = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

function loadUsage() {
  try {
    const u = JSON.parse(localStorage.getItem(USAGE_KEY)) || {};
    return u.day === ptDay() ? u : { day: ptDay(), count: 0 };
  } catch { return { day: ptDay(), count: 0 }; }
}
function countTextRequest() {
  const u = loadUsage();
  u.count += 1;
  localStorage.setItem(USAGE_KEY, JSON.stringify(u));
  renderQuota();
}
function resetTimeLocal() {
  const now = new Date();
  const pt = new Date(now.toLocaleString("en-US", { timeZone: "America/Los_Angeles" }));
  const offset = now.getTime() - pt.getTime();
  const nextMidnightPt = new Date(pt);
  nextMidnightPt.setHours(24, 0, 0, 0);
  return new Date(nextMidnightPt.getTime() + offset).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
function renderQuota() {
  const left = Math.max(0, DAILY_TEXT_LIMIT - loadUsage().count);
  $("quota-fill").style.transform = `scaleX(${left / DAILY_TEXT_LIMIT})`;
  $("quota").classList.toggle("low", left <= 3);
  $("quota-text").textContent = left
    ? `${left} of ${DAILY_TEXT_LIMIT} summaries left today`
    : `Daily summaries used up. Resets at ${resetTimeLocal()}`;
}

/* ---------------- storage: sessions ---------------- */

function loadEntries() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY)) || []; } catch { return []; }
}
function saveEntries(list) {
  localStorage.setItem(STORE_KEY, JSON.stringify(list));
}
function getEntry(id) {
  return loadEntries().find((e) => e.id === id);
}
function upsertEntry(entry) {
  const list = loadEntries().filter((e) => e.id !== entry.id);
  list.unshift(entry);
  list.sort((a, b) => b.date.localeCompare(a.date));
  saveEntries(list);
}
function patchEntry(id, patch) {
  const e = getEntry(id);
  if (e) upsertEntry({ ...e, ...patch });
}
function deleteEntry(id) {
  saveEntries(loadEntries().filter((e) => e.id !== id));
}

/* ---------------- storage: profile (weak spots + phrases) ---------------- */

function loadProfile() {
  try {
    const p = JSON.parse(localStorage.getItem(PROFILE_KEY)) || {};
    return { issues: p.issues || {}, phrases: p.phrases || [] };
  } catch { return { issues: {}, phrases: [] }; }
}
function saveProfile(p) {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(p));
}

const issueScore = (i) => i.count - 2 * (i.improved || 0);

function activeIssues(p = loadProfile()) {
  return Object.values(p.issues).filter((i) => !i.resolved).sort((a, b) => issueScore(b) - issueScore(a) || b.count - a.count);
}

function getFocus() {
  const p = loadProfile();
  const issues = activeIssues(p).filter((i) => issueScore(i) > 0).slice(0, 3).map((i) => i.label);
  const phrases = p.phrases
    .filter((x) => !x.learned)
    .sort((a, b) => (a.uses || 0) - (b.uses || 0) || a.added.localeCompare(b.added))
    .slice(0, 3)
    .map((x) => x.text);
  return { issues, phrases };
}

function addPhrase(text) {
  const t = clean(text);
  if (!t) return false;
  const p = loadProfile();
  if (p.phrases.some((x) => norm(x.text) === norm(t))) return false;
  p.phrases.unshift({ id: uid(), text: t, added: new Date().toISOString(), uses: 0, learned: false });
  saveProfile(p);
  return true;
}

function applyResultToProfile(entry, result) {
  if (entry.profileApplied) return;
  const p = loadProfile();
  const now = new Date().toISOString();
  for (const is of result.issues || []) {
    const key = norm(is.label);
    if (!key) continue;
    const cur = p.issues[key] || { label: clean(is.label), count: 0, improved: 0, firstSeen: now };
    cur.count += 1;
    cur.lastSeen = now;
    cur.example = is.example;
    cur.better = is.better;
    cur.resolved = false;
    p.issues[key] = cur;
  }
  const seenNow = new Set((result.issues || []).map((i) => norm(i.label)));
  for (const label of result.improved || []) {
    const key = norm(label);
    if (p.issues[key] && !seenNow.has(key)) {
      p.issues[key].improved = (p.issues[key].improved || 0) + 1;
      p.issues[key].lastImproved = now;
    }
  }
  for (const used of result.usedPhrases || []) {
    const ph = p.phrases.find((x) => norm(x.text) === norm(used) || norm(used).includes(norm(x.text)) || norm(x.text).includes(norm(used)));
    if (ph) {
      ph.uses = (ph.uses || 0) + 1;
      ph.lastUsed = now;
      if (ph.uses >= LEARNED_AFTER) ph.learned = true;
    }
  }
  saveProfile(p);
}

function renderHomeStats() {
  const list = loadEntries();
  if (!list.length) { $("home-stats").textContent = ""; return; }
  const min = Math.round(list.reduce((s, e) => s + (e.durationSec || 0), 0) / 60);
  $("home-stats").textContent = `${list.length} session${list.length > 1 ? "s" : ""} · ${min} min of speaking`;
}

/* ---------------- partner (photo, name, character) ---------------- */

function loadPartner() {
  try {
    const p = JSON.parse(localStorage.getItem(PARTNER_KEY)) || {};
    return { name: clean(p.name || "") || "Emma", persona: p.persona || "", profile: p.profile || "", photo: p.photo || null };
  } catch { return { name: "Emma", persona: "", profile: "", photo: null }; }
}
const partnerName = () => loadPartner().name;

function applyOrbLook(orb, img, photo) {
  orb.classList.toggle("photo", !!photo);
  if (photo) img.src = photo; else img.removeAttribute("src");
}

function renderPartnerUI() {
  const p = loadPartner();
  $("partner-chip-name").textContent = p.name;
  $("partner-chip-avatar").style.backgroundImage = p.photo ? `url("${p.photo}")` : "";
  document.querySelectorAll(".partner-name").forEach((el) => (el.textContent = p.name));
}

// Center-crops the picture to a square (slightly towards the top, where faces usually are) and compresses it.
function fileToAvatar(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth, h = img.naturalHeight, side = Math.min(w, h);
      const sx = (w - side) / 2, sy = h > w ? (h - side) * 0.3 : 0;
      const c = document.createElement("canvas");
      c.width = c.height = 480;
      c.getContext("2d").drawImage(img, sx, sy, side, side, 0, 0, 480, 480);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", 0.85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Could not read this image. Try a JPG or PNG.")); };
    img.src = url;
  });
}

let draftPhoto = null;

function openPartner() {
  const p = loadPartner();
  draftPhoto = p.photo;
  $("partner-name").value = p.name === "Emma" && !localStorage.getItem(PARTNER_KEY) ? "" : p.name;
  $("partner-persona").value = p.persona;
  $("persona-details").hidden = !p.profile;
  $("persona-profile").textContent = p.profile;
  applyOrbLook($("partner-preview"), $("partner-preview-img"), draftPhoto);
  $("btn-partner-reset").style.display = draftPhoto ? "" : "none";
  show("partner");
}

$("btn-partner").addEventListener("click", openPartner);
$("partner-file").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    draftPhoto = await fileToAvatar(file);
    applyOrbLook($("partner-preview"), $("partner-preview-img"), draftPhoto);
    $("btn-partner-reset").style.display = "";
  } catch (err) { toast(err.message); }
});
$("btn-partner-reset").addEventListener("click", () => {
  draftPhoto = null;
  applyOrbLook($("partner-preview"), $("partner-preview-img"), null);
  $("btn-partner-reset").style.display = "none";
});
$("btn-partner-save").addEventListener("click", async () => {
  const old = loadPartner();
  const btn = $("btn-partner-save");
  const data = {
    name: clean($("partner-name").value).slice(0, 24) || "Emma",
    persona: $("partner-persona").value.trim().slice(0, 500),
    profile: old.profile,
    photo: draftPhoto,
  };
  // Expand the short description into a detailed character the voice model can really play.
  if (!data.persona) data.profile = "";
  else if (data.persona !== old.persona || data.name !== old.name || !old.profile) {
    btn.disabled = true;
    btn.textContent = "Creating the character…";
    try {
      const { profile } = await api("/api/persona", { name: data.name, persona: data.persona });
      data.profile = profile || "";
    } catch (err) {
      data.profile = "";
      data.warned = true;
      toast("Saved, but couldn't build the detailed character right now. The short description will be used.");
    } finally {
      btn.disabled = false;
      btn.textContent = "Save";
    }
  }
  try {
    const { warned, ...toStore } = data;
    localStorage.setItem(PARTNER_KEY, JSON.stringify(toStore));
  } catch {
    toast("Not enough space to save this photo. Try a smaller one.");
    return;
  }
  renderPartnerUI();
  show("home");
  if (!data.warned) toast(`Saved. You'll talk with ${data.name} next session.`);
});

/* ---------------- session length ---------------- */

function getDuration() {
  const v = Number(localStorage.getItem(DURATION_KEY));
  return DURATIONS.includes(v) ? v : DURATIONS[0];
}

function renderDuration() {
  const box = $("duration");
  if (!box.querySelector(".seg-btn")) {
    box.innerHTML = `<span class="seg-thumb" aria-hidden="true"></span>` +
      DURATIONS.map((m) => `<button class="seg-btn" data-min="${m}" role="radio">${m} min</button>`).join("");
  }
  const cur = getDuration();
  box.querySelectorAll(".seg-btn").forEach((b) => {
    const on = Number(b.dataset.min) === cur;
    b.classList.toggle("active", on);
    b.setAttribute("aria-checked", on);
  });
  // The white thumb glides to the selected option (CSS transition on transform).
  box.style.setProperty("--seg-index", DURATIONS.indexOf(cur));
}

$("duration").addEventListener("click", (e) => {
  const b = e.target.closest("[data-min]");
  if (!b) return;
  localStorage.setItem(DURATION_KEY, b.dataset.min);
  renderDuration();
});

/* ---------------- topics + interview setup ---------------- */

let shownTopics = [];
let seenInPicker = new Set(); // topics already shown since you opened the picker

function recentTopics() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; }
}
function rememberTopic(title) {
  const list = [title, ...recentTopics().filter((t) => t !== title)].slice(0, RECENT_TOPICS);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

function renderTopics() {
  // Skip recently discussed topics and anything already shown in this picker.
  let picked = pickRandom(3, [...recentTopics(), ...seenInPicker]);
  if (picked.some((t) => seenInPicker.has(t.title))) { seenInPicker = new Set(); picked = pickRandom(3, recentTopics()); }
  shownTopics = picked;
  shownTopics.forEach((t) => seenInPicker.add(t.title));
  $("topic-list").innerHTML = shownTopics
    .map(
      (t, i) => `<button class="topic-card" data-i="${i}">
        <span class="topic-emoji">${t.emoji}</span>
        <span class="topic-text"><span class="topic-title">${esc(t.title)}</span><span class="topic-hint">${esc(t.prompt)}</span></span>
        <svg class="chev" viewBox="0 0 8 14" width="8" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m1 1 6 6-6 6"/></svg>
      </button>`
    )
    .join("");
}

$("btn-start").addEventListener("click", () => { seenInPicker = new Set(); renderTopics(); show("topics"); });
$("btn-shuffle").addEventListener("click", () => renderTopics());
$("topic-list").addEventListener("click", (e) => {
  const card = e.target.closest(".topic-card");
  if (card) startSession({ mode: "topic", topic: shownTopics[Number(card.dataset.i)] });
});
$("btn-free").addEventListener("click", () => startSession({ mode: "free", topic: null }));

$("btn-interview").addEventListener("click", () => {
  try {
    const saved = JSON.parse(localStorage.getItem(INTERVIEW_KEY)) || {};
    $("iv-role").value = saved.role || "";
    $("iv-text").value = saved.text || "";
  } catch {}
  show("interview");
});

$("btn-iv-start").addEventListener("click", () => {
  const role = clean($("iv-role").value);
  const text = $("iv-text").value.trim();
  if (!role && text.length < 30) {
    toast("Add the role or paste the vacancy text first.");
    return;
  }
  localStorage.setItem(INTERVIEW_KEY, JSON.stringify({ role, text }));
  startSession({ mode: "interview", topic: { emoji: "🧑‍💼", title: role || "Job interview", prompt: text } });
});

/* ---------------- audio ---------------- */

// Captures the mic, downsamples to 16 kHz mono and emits 100 ms chunks of 16-bit PCM.
const WORKLET = `
class MicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.acc = 0; this.cnt = 0; this.phase = 0; this.sq = 0;
    this.out = new Int16Array(1600); this.idx = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i]; this.cnt++; this.phase += 1;
      if (this.phase >= this.ratio) {
        this.phase -= this.ratio;
        const v = Math.max(-1, Math.min(1, this.acc / this.cnt));
        this.acc = 0; this.cnt = 0;
        this.sq += v * v;
        this.out[this.idx++] = v < 0 ? v * 0x8000 : v * 0x7fff;
        if (this.idx === this.out.length) {
          const rms = Math.sqrt(this.sq / this.out.length);
          this.port.postMessage({ pcm: this.out.buffer, rms }, [this.out.buffer]);
          this.out = new Int16Array(1600); this.idx = 0; this.sq = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("mic-processor", MicProcessor);
`;

let S = null; // current session state

async function setupMic() {
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
  await S.inCtx.audioWorklet.addModule(url);
  URL.revokeObjectURL(url);
  const src = S.inCtx.createMediaStreamSource(S.stream);
  const node = new AudioWorkletNode(S.inCtx, "mic-processor");
  const silent = S.inCtx.createGain();
  silent.gain.value = 0;
  src.connect(node).connect(silent).connect(S.inCtx.destination);
  node.port.onmessage = ({ data }) => {
    if (!S) return;
    S.micLevel = S.paused ? 0 : data.rms;
    if (S.micLevel > 0.02) S.lastVoiceAt = Date.now();
    if (S.session && !S.reconnecting && !S.ending && !S.paused) {
      try {
        S.session.sendRealtimeInput({ audio: { data: b64FromBuffer(data.pcm), mimeType: "audio/pcm;rate=16000" } });
      } catch { /* socket closing; ignore */ }
    }
  };
  S.micNode = node;
}

function setupPlayback() {
  S.playGain = S.outCtx.createGain();
  S.analyser = S.outCtx.createAnalyser();
  S.analyser.fftSize = 512;
  S.playGain.connect(S.analyser).connect(S.outCtx.destination);
  S.nextTime = 0;
  S.sources = new Set();
}

function playChunk(b64) {
  const pcm = new Int16Array(bufferFromB64(b64));
  if (!pcm.length) return;
  const f32 = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) f32[i] = pcm[i] / 32768;
  const buf = S.outCtx.createBuffer(1, f32.length, 24000);
  buf.copyToChannel(f32, 0);
  const src = S.outCtx.createBufferSource();
  src.buffer = buf;
  src.connect(S.playGain);
  const t = Math.max(S.outCtx.currentTime + 0.03, S.nextTime);
  src.start(t);
  S.nextTime = t + buf.duration;
  S.sources.add(src);
  src.onended = () => S && S.sources.delete(src);
}

function stopPlayback() {
  if (!S?.sources) return;
  S.sources.forEach((s) => { try { s.stop(); } catch {} });
  S.sources.clear();
  S.nextTime = 0;
}

const isSpeaking = () => !!(S?.sources && S.sources.size > 0);

function sendText(text) {
  if (!S?.session || S.reconnecting) return;
  try { S.session.sendRealtimeInput({ text }); } catch {}
}

/* ---------------- transcript ---------------- */

function flushUser() {
  const text = clean(S.userBuf);
  if (text) S.transcript.push({ role: "user", text });
  S.userBuf = "";
}
function flushModel() {
  const text = clean(S.modelBuf);
  if (text) S.transcript.push({ role: "model", text });
  S.modelBuf = "";
}
function setCaption(text, who) {
  const words = clean(text).split(" ").slice(-26).join(" ");
  const el = $("caption");
  el.innerHTML = `<b class="cap-who ${who === "user" ? "you" : "partner"}">${who === "user" ? "You" : esc(S.partner.name)}</b> ${esc(words)}`;
}

/* ---------------- live session ---------------- */

async function connect(handle) {
  const gen = ++S.gen;
  const topic = S.topic ? { title: S.topic.title, prompt: S.topic.prompt } : null;
  const { token, model, config } = await api("/api/token", { mode: S.mode, topic, focus: S.focus, handle, minutes: S.duration / 60, partner: { name: S.partner.name, persona: S.partner.persona, profile: S.partner.profile } });
  const ai = new GoogleGenAI({ apiKey: token, httpOptions: { apiVersion: "v1alpha" } });
  const session = await ai.live.connect({
    model,
    config,
    callbacks: {
      onopen: () => {},
      onmessage: (msg) => handleMessage(msg, gen),
      onerror: (e) => console.error("Live error", e),
      onclose: (e) => handleClose(e, gen),
    },
  });
  if (!S || gen !== S.gen) { try { session.close(); } catch {} return; }
  S.session = session;
}

function handleMessage(msg, gen) {
  if (!S || gen !== S.gen || S.ending) return;

  const upd = msg.sessionResumptionUpdate;
  if (upd?.resumable && upd.newHandle) S.handle = upd.newHandle;

  if (msg.goAway) { reconnect(); return; }

  const sc = msg.serverContent;
  if (!sc || S.paused) return;

  if (sc.interrupted) { stopPlayback(); flushModel(); }

  if (sc.inputTranscription?.text) {
    if (S.modelBuf.trim()) flushModel();
    S.userBuf += sc.inputTranscription.text;
    setCaption(S.userBuf, "user");
  }
  if (sc.outputTranscription?.text) {
    if (S.userBuf.trim()) flushUser();
    S.modelBuf += sc.outputTranscription.text;
    setCaption(S.modelBuf, "model");
  }
  for (const part of sc.modelTurn?.parts || []) {
    if (part.inlineData?.data && /^audio/.test(part.inlineData.mimeType || "audio")) playChunk(part.inlineData.data);
  }
  if (sc.turnComplete) flushModel();
}

function handleClose(e, gen) {
  if (!S || gen !== S.gen || S.ending || S.reconnecting) return;
  console.warn("Live connection closed", e?.code, e?.reason);
  if (secondsLeft() > 5) reconnect(e?.reason);
  else endSession();
}

async function reconnect(reason) {
  if (!S || S.ending || S.reconnecting) return;
  if (!S.handle || S.reconnects >= 4) {
    toast(reason ? `Connection lost: ${reason}` : "Connection lost.");
    endSession();
    return;
  }
  S.reconnecting = true;
  S.reconnects++;
  $("status").textContent = "Reconnecting…";
  const old = S.session;
  S.session = null;
  stopPlayback();
  flushUser(); flushModel();
  try {
    await connect(S.handle);
    try { old?.close(); } catch {}
  } catch (err) {
    console.error(err);
    S.reconnecting = false;
    toast(friendlyError(err));
    endSession();
    return;
  }
  S.reconnecting = false;
}

function elapsedSeconds() {
  if (!S?.startedAt) return 0;
  const now = Date.now();
  const paused = S.pausedTotal + (S.paused ? now - S.pausedAt : 0);
  return Math.floor((now - S.startedAt - paused) / 1000);
}
const secondsLeft = () => Math.max(0, S.duration - elapsedSeconds());

function tick() {
  if (!S || S.ending || S.paused) return;
  const left = secondsLeft();
  $("timer").textContent = fmtTime(left);
  $("timer").classList.toggle("low", left <= 60);

  // Ask the partner to wrap up only in a natural pause: never while they are talking
  // (a new message would cut them off) and not while you are mid-sentence.
  const userTalking = Date.now() - (S.lastVoiceAt || 0) < 700;
  if (!S.wrapSent && left <= WRAP_UP_AT && left > 0 && S.session && !isSpeaking() && !userTalking) {
    S.wrapSent = true;
    sendText(MSG_WRAP);
  }
  if (left <= 0) {
    S.zeroAt = S.zeroAt || Date.now();
    const overtime = (Date.now() - S.zeroAt) / 1000;
    // Let the partner finish the goodbye, and let you finish your sentence, before closing.
    if ((isSpeaking() || userTalking) && overtime < MAX_OVERTIME) return;
    if (overtime < 1.5) return;
    endSession();
  }
}

function togglePause(silent = false) {
  if (!S || S.ending || !S.startedAt) return;
  const btn = $("btn-pause");
  if (!S.paused) {
    S.autoPaused = false;
    S.paused = true;
    S.pausedAt = Date.now();
    stopPlayback();
    flushUser(); flushModel();
    try { S.session?.sendRealtimeInput({ audioStreamEnd: true }); } catch {}
    btn.textContent = "Resume";
    btn.classList.add("paused");
    $("status").textContent = "Paused";
    $("caption").textContent = "";
  } else {
    S.pausedTotal += Date.now() - S.pausedAt;
    S.paused = false;
    S.autoPaused = false;
    // iOS suspends audio when the app goes to the background; wake it up again.
    S.inCtx?.resume?.();
    S.outCtx?.resume?.();
    btn.textContent = "Pause";
    btn.classList.remove("paused");
    if (!silent) sendText(MSG_RESUME);
  }
}

// End with a short undo window instead of ending instantly (protects from accidental taps).
const UNDO_SECONDS = 5;
function requestEnd() {
  if (!S || S.ending) return;
  if (!S.startedAt) { endSession(); return; } // still connecting: nothing to lose
  if (S.endPending) return;
  S.wasPausedBeforeEnd = S.paused;
  if (!S.paused) togglePause();
  S.endPending = true;
  $("session-actions").classList.add("ending");
  const fill = $("undo-fill");
  fill.style.transition = "none";
  fill.style.transform = "scaleX(1)";
  requestAnimationFrame(() => requestAnimationFrame(() => {
    fill.style.transition = `transform ${UNDO_SECONDS}s linear`;
    fill.style.transform = "scaleX(0)";
  }));
  S.endTimer = setTimeout(() => endSession(), UNDO_SECONDS * 1000);
}
function cancelEnd() {
  if (!S || !S.endPending) return;
  clearTimeout(S.endTimer);
  S.endPending = false;
  $("session-actions").classList.remove("ending");
  if (!S.wasPausedBeforeEnd && S.paused) togglePause(true); // quick undo: carry on without a "welcome back"
}

document.addEventListener("visibilitychange", () => {
  if (!S || S.ending || !S.startedAt) return;
  if (document.hidden && !S.paused) {
    togglePause();
    S.autoPaused = true;
  } else if (!document.hidden && S.autoPaused) {
    toast("Paused while you were away. Tap Resume when you're ready.");
  }
});

function animate() {
  if (!S || S.ending) return;
  const orb = $("orb");
  let level = 0;
  const speaking = isSpeaking();
  if (speaking && S.analyser) {
    const arr = new Float32Array(S.analyser.fftSize);
    S.analyser.getFloatTimeDomainData(arr);
    let sq = 0;
    for (const v of arr) sq += v * v;
    level = Math.sqrt(sq / arr.length);
  }
  const userTalking = !speaking && !S.paused && S.micLevel > 0.02;
  orb.classList.toggle("user", userTalking);
  orb.classList.toggle("idle", S.paused || (!speaking && !userTalking));
  orb.classList.toggle("paused", S.paused);
  if (S.partner.photo) {
    // Photo mode: a pulsing ring around the picture follows the voice; the photo barely "breathes".
    const ring = speaking ? 6 + Math.min(level * 70, 26) : userTalking ? 4 + Math.min(S.micLevel * 90, 18) : 0;
    orb.style.setProperty("--ring", `${ring.toFixed(1)}px`);
    orb.style.setProperty("--s", (speaking ? 1 + Math.min(level * 0.6, 0.04) : 1).toFixed(3));
  } else {
    const scale = speaking ? 1 + Math.min(level * 3, 0.35) : userTalking ? 1 + Math.min(S.micLevel * 4, 0.3) : 1;
    orb.style.setProperty("--s", scale.toFixed(3));
  }
  if (S.paused) $("status").textContent = "Paused";
  else if (!S.reconnecting && S.session) {
    $("status").textContent = speaking ? `${S.partner.name} is speaking…` : userTalking ? "Listening…" : "Your turn";
  }
  S.raf = requestAnimationFrame(animate);
}

async function startSession({ mode, topic }) {
  if (S) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  // Audio contexts must be created inside the tap, before any await (iOS requirement).
  S = {
    mode, topic, focus: getFocus(), duration: getDuration() * 60, partner: loadPartner(),
    gen: 0, session: null, handle: null, reconnects: 0, reconnecting: false, ending: false,
    paused: false, pausedAt: 0, pausedTotal: 0, wrapSent: false, zeroAt: 0,
    transcript: [], userBuf: "", modelBuf: "", micLevel: 0,
    inCtx: new Ctx(), outCtx: new Ctx(), startedAt: 0,
  };
  S.inCtx.resume();
  S.outCtx.resume();

  $("session-topic").textContent = topic ? `${topic.emoji} ${mode === "interview" ? "Interview: " : ""}${topic.title}` : "💬 Free talk";
  $("timer").textContent = fmtTime(S.duration);
  $("timer").classList.remove("low");
  $("status").textContent = "Connecting…";
  $("caption").textContent = "";
  $("orb").className = "orb idle";
  applyOrbLook($("orb"), $("orb-img"), S.partner.photo);
  $("session-actions").classList.remove("ending");
  $("btn-pause").textContent = "Pause";
  $("btn-pause").classList.remove("paused");
  show("session");

  try {
    S.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    setupPlayback();
    await setupMic();
    await connect(null);
    if (!S || S.ending) return;
    sendText(MSG_KICKOFF);
    S.startedAt = Date.now();
    S.timer = setInterval(tick, 500);
    try { S.wakeLock = await navigator.wakeLock?.request("screen"); } catch {}
    animate();
  } catch (err) {
    console.error(err);
    if (!S || S.ending) return; // user already ended the session while it was connecting
    teardown();
    S = null;
    show("home");
    toast(friendlyError(err));
  }
}

function teardown() {
  if (!S) return;
  clearInterval(S.timer);
  cancelAnimationFrame(S.raf);
  try { S.session?.close(); } catch {}
  stopPlayback();
  S.stream?.getTracks().forEach((t) => t.stop());
  try { S.micNode?.port.close(); } catch {}
  S.inCtx?.close().catch(() => {});
  S.outCtx?.close().catch(() => {});
  S.wakeLock?.release?.().catch(() => {});
}

function endSession() {
  if (!S || S.ending) return;
  S.ending = true;
  clearTimeout(S.endTimer);
  flushUser();
  flushModel();
  teardown();

  const durationSec = Math.min(S.duration, elapsedSeconds());
  const { transcript, topic, mode, focus } = S;
  const partnerNameAtSession = S.partner.name;
  S = null;

  const userWords = transcript.filter((t) => t.role === "user").reduce((n, t) => n + wordCount(t.text), 0);
  if (!userWords && durationSec < 30) {
    show("home");
    toast("Session was too short to save.");
    return;
  }

  if (mode === "topic" && topic) rememberTopic(topic.title);
  const entry = {
    id: Date.now().toString(36),
    date: new Date().toISOString(),
    mode,
    topic: topic ? (mode === "interview" ? `Interview: ${topic.title}` : topic.title) : "Free talk",
    emoji: topic ? topic.emoji : "💬",
    durationSec,
    transcript,
    focus,
    partnerName: partnerNameAtSession,
    summary: null,
    summaryUk: null,
  };
  upsertEntry(entry);
  openSummary(entry.id, "home");
  generateSummary(entry.id);
}

$("btn-end").addEventListener("click", () => requestEnd());
$("btn-undo-end").addEventListener("click", () => cancelEnd());
$("btn-pause").addEventListener("click", () => togglePause());

/* ---------------- summary ---------------- */

const view = { id: null, back: "home", uk: false };
const loading = new Set();
const translating = new Set();
const errors = {};
const autoRetried = new Set();

function openSummary(id, back) {
  view.id = id;
  view.back = back;
  view.uk = false;
  renderSummary();
  show("summary");
}

function sessionStats(e) {
  const words = (role) => (e.transcript || []).filter((t) => t.role === role).reduce((n, t) => n + wordCount(t.text), 0);
  const you = words("user"), partner = words("model");
  const share = you + partner ? Math.round((you / (you + partner)) * 100) : 0;
  return { you, share, streak: streakDays() };
}

// Consecutive days (ending today) with at least one saved session.
function streakDays() {
  const days = new Set(loadEntries().map((x) => new Date(x.date).toDateString()));
  let n = 0;
  const d = new Date();
  while (days.has(d.toDateString())) { n++; d.setDate(d.getDate() - 1); }
  return n;
}

function renderSummary() {
  const e = getEntry(view.id);
  if (!e) { show(view.back); return; }
  const min = Math.max(1, Math.round(e.durationSec / 60));
  const uk = view.uk && e.summaryUk;
  let main = "";

  if (e.summary) {
    const tLabel = translating.has(e.id) ? "Перекладаю…" : view.uk ? "Show in English" : "Перекласти українською";
    main += `<div class="card"><p class="summary-text">${esc(uk ? e.summaryUk : e.summary)}</p></div>
      <div class="btn-row"><button class="btn tinted" id="btn-translate" ${translating.has(e.id) ? "disabled" : ""}>${tLabel}</button></div>`;

    if (e.interviewFeedback) {
      main += `<div class="section-title">Interview feedback</div>
        <div class="card"><p class="summary-text">${esc(uk && e.feedbackUk ? e.feedbackUk : e.interviewFeedback)}</p></div>`;
    }

    const fixes = (e.corrections || []).filter((c) => isRealFix(c.said, c.better));
    if (fixes.length) {
      const saved = new Set(loadProfile().phrases.map((p) => norm(p.text)));
      main += `<div class="section-title">Corrections</div><div class="group">` +
        fixes
          .map((c, i) => {
            const done = saved.has(norm(c.better));
            return `<div class="row fix">
              <div class="fix-text"><span class="fix-said">${esc(c.said)}</span><br/><span class="fix-better">${esc(c.better)}</span></div>
              <button class="save-btn ${done ? "done" : ""}" data-fix="${i}" ${done ? "disabled" : ""}>${done ? "Saved" : "＋ Learn"}</button>
            </div>`;
          })
          .join("") + `</div>`;
    }

    const chips = [];
    for (const label of e.improved || []) chips.push(`<span class="chip">✓ ${esc(label)}</span>`);
    for (const is of e.issues || []) chips.push(`<span class="chip warn">${esc(is.label)}</span>`);
    if (chips.length) main += `<div class="section-title">Focus areas</div><div class="chips">${chips.join("")}</div>`;

    const targets = e.focus?.phrases || [];
    if (targets.length) {
      const used = (e.usedPhrases || []).map(norm);
      const wasUsed = (t) => used.some((u) => u === norm(t) || u.includes(norm(t)) || norm(t).includes(u));
      main += `<div class="section-title">Phrases practised</div><div class="chips">` +
        targets.map((t) => `<span class="chip ${wasUsed(t) ? "" : "warn"}">${wasUsed(t) ? "✓" : "○"} ${esc(t)}</span>`).join("") +
        `</div>`;
    }
  } else if (loading.has(e.id)) {
    main = `<div class="card loading"><div class="spinner"></div>Analyzing your session…</div>`;
  } else {
    main = `<div class="card"><p class="summary-text">${esc(errors[e.id] ? friendlyError({ message: errors[e.id] }) : "Summary is not ready yet.")}</p></div>
      <div class="btn-row"><button class="btn tinted" id="btn-retry">Generate summary</button></div>`;
  }

  const lines = (e.transcript || [])
    .map((t) => `<p class="line ${t.role === "user" ? "user" : ""}"><b>${t.role === "user" ? "You" : esc(e.partnerName || "Emma")}:</b> ${esc(t.text)}</p>`)
    .join("");

  const st = sessionStats(e);
  const stats = `<div class="stats">
      <div class="stat"><span class="stat-value">${st.you}</span><span class="stat-label">words you said</span></div>
      <div class="stat"><span class="stat-value">${st.share}%</span><span class="stat-label">of the talking was you</span></div>
      <div class="stat"><span class="stat-value">${st.streak || 1}</span><span class="stat-label">day${(st.streak || 1) > 1 ? "s" : ""} in a row</span></div>
    </div>`;

  $("summary-body").innerHTML = `
    <div class="meta"><span class="meta-title">${e.emoji} ${esc(e.topic)}</span><span class="meta-sub">${fmtDate(e.date)}, ${min} min</span></div>
    ${stats}
    ${main}
    ${lines ? `<details class="transcript"><summary>Show transcript</summary>${lines}</details>` : ""}
    <div class="btn-row"><button class="btn primary" id="btn-done">Done</button></div>
    <button class="btn plain danger" id="btn-delete">Delete session</button>`;

  $("btn-done").onclick = () => show(view.back === "archive" ? (renderArchive(), "archive") : "home");
  $("btn-delete").onclick = () => {
    if (confirm("Delete this session from the archive?")) {
      deleteEntry(e.id);
      if (view.back === "archive") { renderArchive(); show("archive"); } else show("home");
    }
  };
  $("btn-retry") && ($("btn-retry").onclick = () => generateSummary(e.id));
  $("btn-translate") && ($("btn-translate").onclick = () => toggleTranslation(e.id));
  document.querySelectorAll("[data-fix]").forEach((b) => {
    b.onclick = () => {
      const c = (e.corrections || []).filter((x) => isRealFix(x.said, x.better))[Number(b.dataset.fix)];
      if (c && addPhrase(c.better)) toast(`Added to My phrases. ${partnerName()} will use it in your next sessions.`);
      renderSummary();
    };
  });
}

async function generateSummary(id) {
  const e = getEntry(id);
  if (!e || loading.has(id)) return;
  loading.add(id);
  delete errors[id];
  if (view.id === id) renderSummary();
  try {
    const knownIssues = activeIssues().slice(0, 15).map((i) => i.label);
    const result = await api("/api/summary", {
      transcript: e.transcript,
      topic: e.topic,
      mode: e.mode,
      knownIssues,
      targetPhrases: e.focus?.phrases || [],
    });
    applyResultToProfile(e, result);
    patchEntry(id, {
      summary: result.summary,
      corrections: result.corrections,
      issues: result.issues,
      improved: result.improved,
      usedPhrases: result.usedPhrases,
      interviewFeedback: result.interviewFeedback,
      summaryUk: null,
      feedbackUk: null,
      profileApplied: true,
    });
  } catch (err) {
    errors[id] = err.message;
    // One automatic retry after a short pause if Gemini was just busy.
    if (!autoRetried.has(id) && /50[0234]|UNAVAILABLE|high demand|overloaded|timed out|INTERNAL/i.test(String(err.message))) {
      autoRetried.add(id);
      setTimeout(() => generateSummary(id), 20000);
    }
  } finally {
    loading.delete(id);
    if (view.id === id && currentScreen === "summary") renderSummary();
  }
}

async function toggleTranslation(id) {
  const e = getEntry(id);
  if (!e) return;
  if (view.uk || e.summaryUk) {
    view.uk = !view.uk;
    renderSummary();
    return;
  }
  translating.add(id);
  renderSummary();
  try {
    const texts = [e.summary];
    if (e.interviewFeedback) texts.push(e.interviewFeedback);
    const { translations } = await api("/api/translate", { texts });
    patchEntry(id, { summaryUk: translations[0] || "", feedbackUk: translations[1] || "" });
    view.uk = true;
  } catch (err) {
    toast(friendlyError(err));
  } finally {
    translating.delete(id);
    if (view.id === id && currentScreen === "summary") renderSummary();
  }
}

/* ---------------- archive ---------------- */

function renderArchive() {
  const list = loadEntries();
  if (!list.length) {
    $("archive-list").innerHTML = `<p class="empty">No sessions yet.<br/>Your summaries will appear here.</p>`;
    return;
  }
  $("archive-list").innerHTML = `<div class="group">` + list
    .map(
      (e) => `<button class="row arch-item" data-id="${e.id}">
        <div class="arch-head"><span class="arch-topic">${e.emoji} ${esc(e.topic)}</span><span>${fmtDate(e.date)}</span></div>
        <div class="arch-preview">${esc(e.summary || "No summary yet. Tap to create it.")}</div>
        <svg class="chev" viewBox="0 0 8 14" width="8" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m1 1 6 6-6 6"/></svg>
      </button>`
    )
    .join("") + `</div>`;
}


$("archive-list").addEventListener("click", (e) => {
  const item = e.target.closest(".arch-item");
  if (item) openSummary(item.dataset.id, "archive");
});

/* ---------------- weak spots ---------------- */

function renderProgress() {
  const p = loadProfile();
  const all = Object.entries(p.issues);
  if (!all.length) {
    $("progress-list").innerHTML = `<p class="empty">Nothing here yet.<br/>After each session, the things worth<br/>practising will be collected here.</p>`;
    return;
  }
  const focus = new Set(getFocus().issues.map(norm));
  const sorted = all.sort(([, a], [, b]) => (!!a.resolved - !!b.resolved) || issueScore(b) - issueScore(a));
  $("progress-list").innerHTML =
    `<p class="list-intro">${esc(partnerName())} quietly steers conversations towards the top 3 so you practise them. Summaries track whether you're improving.</p><div class="group">` +
    sorted
      .map(([key, i]) => {
        const better = i.lastImproved && (!i.lastSeen || i.lastImproved > i.lastSeen);
        const badge = i.resolved
          ? `<span class="badge grey">Got it</span>`
          : focus.has(key)
          ? `<span class="badge">In focus</span>`
          : better
          ? `<span class="badge">Getting better</span>`
          : "";
        return `<div class="row item">
          <div class="item-head"><span class="item-title">${esc(i.label)}</span>${badge}</div>
          <div class="item-meta">Seen in ${i.count} session${i.count > 1 ? "s" : ""}${i.improved ? ` · correct ${i.improved}×` : ""}</div>
          ${isRealFix(i.example, i.better) ? `<div class="item-meta"><span class="fix-said">${esc(i.example)}</span> → <span class="fix-better">${esc(i.better || "")}</span></div>` : ""}
          <button class="mini-btn" data-resolve="${esc(key)}">${i.resolved ? "Practise again" : "Mark as learned"}</button>
          <button class="mini-btn danger" data-del-issue="${esc(key)}">Delete</button>
        </div>`;
      })
      .join("") + `</div>`;
}


$("progress-list").addEventListener("click", (e) => {
  const r = e.target.closest("[data-resolve]");
  const d = e.target.closest("[data-del-issue]");
  if (!r && !d) return;
  const p = loadProfile();
  if (r && p.issues[r.dataset.resolve]) p.issues[r.dataset.resolve].resolved = !p.issues[r.dataset.resolve].resolved;
  if (d && confirm("Remove this focus area?")) delete p.issues[d.dataset.delIssue];
  saveProfile(p);
  renderProgress();
});

/* ---------------- phrases ---------------- */

function renderPhrases() {
  const p = loadProfile();
  if (!p.phrases.length) {
    $("phrase-list").innerHTML = `<p class="empty">Add phrases you want to learn,<br/>or save them from session summaries.<br/>${esc(partnerName())} will weave them into your conversations.</p>`;
    return;
  }
  const focus = new Set(getFocus().phrases.map(norm));
  const sorted = [...p.phrases].sort((a, b) => a.learned - b.learned || b.added.localeCompare(a.added));
  $("phrase-list").innerHTML =
    `<p class="list-intro">${esc(partnerName())} uses up to 3 phrases per session. A phrase is marked learned after you use it in ${LEARNED_AFTER} sessions.</p><div class="group">` +
    sorted
      .map((x) => {
        const badge = x.learned
          ? `<span class="badge grey">Learned</span>`
          : focus.has(norm(x.text))
          ? `<span class="badge">Next session</span>`
          : "";
        return `<div class="row item">
          <div class="item-head"><span class="item-title">${esc(x.text)}</span>${badge}</div>
          <div class="item-meta">Used ${x.uses || 0}/${LEARNED_AFTER}</div>
          <button class="mini-btn" data-learn="${x.id}">${x.learned ? "Practise again" : "Mark as learned"}</button>
          <button class="mini-btn danger" data-del-phrase="${x.id}">Delete</button>
        </div>`;
      })
      .join("") + `</div>`;
}


$("phrase-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("phrase-input");
  if (addPhrase(input.value)) { input.value = ""; renderPhrases(); }
  else if (input.value.trim()) toast("This phrase is already in your list.");
});
$("phrase-list").addEventListener("click", (e) => {
  const l = e.target.closest("[data-learn]");
  const d = e.target.closest("[data-del-phrase]");
  if (!l && !d) return;
  const p = loadProfile();
  if (l) {
    const x = p.phrases.find((y) => y.id === l.dataset.learn);
    if (x) { x.learned = !x.learned; if (!x.learned) x.uses = 0; }
  }
  if (d) p.phrases = p.phrases.filter((y) => y.id !== d.dataset.delPhrase);
  saveProfile(p);
  renderPhrases();
});

/* ---------------- navigation ---------------- */

document.querySelectorAll("[data-back]").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.closest("#screen-summary") && view.back === "archive") { renderArchive(); show("archive"); }
    else show(b.dataset.back);
  })
);

document.querySelectorAll(".tab").forEach((t) =>
  t.addEventListener("click", () => {
    const tab = t.dataset.tab;
    if (tab === "archive") renderArchive();
    if (tab === "progress") renderProgress();
    if (tab === "phrases") renderPhrases();
    show(tab);
  })
);

/* ---------------- holiday mood (auto: 1 Dec – 14 Jan) ---------------- */

function isHolidaySeason(d = new Date()) {
  const m = d.getMonth(), day = d.getDate();
  return m === 11 || (m === 0 && day <= 14);
}

function startSnow() {
  const canvas = $("snow");
  const ctx = canvas.getContext("2d");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  let w = 0, h = 0, dpr = 1, flakes = [];
  const resize = () => {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const count = Math.round((w * h) / 9000);
    flakes = Array.from({ length: count }, () => ({
      x: Math.random() * w, y: Math.random() * h,
      r: 1 + Math.random() * 2.4, s: 0.25 + Math.random() * 0.55,
      drift: Math.random() * Math.PI * 2, o: 0.35 + Math.random() * 0.45,
    }));
  };
  const draw = () => {
    ctx.clearRect(0, 0, w, h);
    for (const f of flakes) {
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(150, 172, 182, ${f.o})`;
      ctx.fill();
    }
  };
  const step = () => {
    if (currentScreen === "home" && !document.hidden) {
      for (const f of flakes) {
        f.y += f.s; f.drift += 0.01; f.x += Math.sin(f.drift) * 0.3;
        if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
      }
      draw();
    }
    requestAnimationFrame(step);
  };
  resize();
  window.addEventListener("resize", resize);
  if (still) draw(); else requestAnimationFrame(step);
}

if (isHolidaySeason()) {
  document.body.classList.add("festive");
  startSnow();
}

renderDuration();
renderPartnerUI();
show("home");
