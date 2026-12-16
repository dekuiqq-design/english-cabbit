import { GoogleGenAI } from "https://esm.sh/@google/genai@3.11.0";
import { pickRandom } from "./topics.js";

const SESSION_SECONDS = 10 * 60;
const STORE_KEY = "eb_sessions_v1";
const PASS_KEY = "eb_passcode";
const KICKOFF = "The learner has just started the session. Greet them briefly and open the conversation.";

/* ---------------- helpers ---------------- */

const $ = (id) => document.getElementById(id);
let currentScreen = "home";

function show(name) {
  document.querySelectorAll(".screen").forEach((s) => s.classList.remove("active"));
  $(`screen-${name}`).classList.add("active");
  currentScreen = name;
  if (name === "home") renderHomeStats();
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
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(m)) return "The free Gemini limit is reached for now. Try again a bit later.";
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
const wordCount = (s) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const fmtTime = (sec) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
const fmtDate = (iso) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/* ---------------- storage ---------------- */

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

function renderHomeStats() {
  const list = loadEntries();
  if (!list.length) { $("home-stats").textContent = ""; return; }
  const min = Math.round(list.reduce((s, e) => s + (e.durationSec || 0), 0) / 60);
  $("home-stats").textContent = `${list.length} session${list.length > 1 ? "s" : ""} · ${min} min of speaking`;
}

/* ---------------- topics ---------------- */

let shownTopics = [];

function renderTopics(exclude = []) {
  shownTopics = pickRandom(3, exclude);
  $("topic-list").innerHTML = shownTopics
    .map(
      (t, i) => `<button class="topic-card" data-i="${i}">
        <span class="topic-emoji">${t.emoji}</span>
        <span class="topic-text"><span class="topic-title">${esc(t.title)}</span><span class="topic-hint">${esc(t.prompt)}</span></span>
      </button>`
    )
    .join("");
}

$("btn-start").addEventListener("click", () => { renderTopics(); show("topics"); });
$("btn-shuffle").addEventListener("click", () => renderTopics(shownTopics.map((t) => t.title)));
$("topic-list").addEventListener("click", (e) => {
  const card = e.target.closest(".topic-card");
  if (card) startSession(shownTopics[Number(card.dataset.i)]);
});
$("btn-free").addEventListener("click", () => startSession(null));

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
    S.micLevel = data.rms;
    if (S.session && !S.reconnecting && !S.ending) {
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
function setCaption(text) {
  const words = clean(text).split(" ");
  $("caption").textContent = words.slice(-28).join(" ");
}

/* ---------------- live session ---------------- */

async function connect(handle) {
  const gen = ++S.gen;
  const topic = S.topic ? { title: S.topic.title, prompt: S.topic.prompt } : null;
  const { token, model, config } = await api("/api/token", { topic, handle });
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
  if (!sc) return;

  if (sc.interrupted) { stopPlayback(); flushModel(); }

  if (sc.inputTranscription?.text) {
    if (S.modelBuf.trim()) flushModel();
    S.userBuf += sc.inputTranscription.text;
    setCaption(S.userBuf);
  }
  if (sc.outputTranscription?.text) {
    if (S.userBuf.trim()) flushUser();
    S.modelBuf += sc.outputTranscription.text;
    setCaption(S.modelBuf);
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
  if (!S.handle || S.reconnects >= 3) {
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

function secondsLeft() {
  return Math.max(0, SESSION_SECONDS - Math.floor((Date.now() - S.startedAt) / 1000));
}

function tick() {
  if (!S || S.ending) return;
  const left = secondsLeft();
  $("timer").textContent = fmtTime(left);
  $("timer").classList.toggle("low", left <= 60);
  if (left <= 0) endSession();
}

function animate() {
  if (!S || S.ending) return;
  const orb = $("orb");
  let level = 0;
  const speaking = S.sources && S.sources.size > 0;
  if (speaking && S.analyser) {
    const arr = new Float32Array(S.analyser.fftSize);
    S.analyser.getFloatTimeDomainData(arr);
    let sq = 0;
    for (const v of arr) sq += v * v;
    level = Math.sqrt(sq / arr.length);
  }
  const userTalking = !speaking && S.micLevel > 0.02;
  orb.classList.toggle("user", userTalking);
  orb.classList.toggle("idle", !speaking && !userTalking);
  const scale = speaking ? 1 + Math.min(level * 3, 0.35) : userTalking ? 1 + Math.min(S.micLevel * 4, 0.3) : 1;
  orb.style.setProperty("--s", scale.toFixed(3));
  if (!S.reconnecting && S.session) {
    $("status").textContent = speaking ? "Emma is speaking…" : userTalking ? "Listening…" : "Your turn";
  }
  S.raf = requestAnimationFrame(animate);
}

async function startSession(topic) {
  if (S) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  // Audio contexts must be created inside the tap, before any await (iOS requirement).
  S = {
    topic, gen: 0, session: null, handle: null, reconnects: 0, reconnecting: false, ending: false,
    transcript: [], userBuf: "", modelBuf: "", micLevel: 0,
    inCtx: new Ctx(), outCtx: new Ctx(), startedAt: 0,
  };
  S.inCtx.resume();
  S.outCtx.resume();

  $("session-topic").textContent = topic ? `${topic.emoji} ${topic.title}` : "💬 Free talk";
  $("timer").textContent = fmtTime(SESSION_SECONDS);
  $("timer").classList.remove("low");
  $("status").textContent = "Connecting…";
  $("caption").textContent = "";
  $("orb").className = "orb idle";
  show("session");

  try {
    S.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    setupPlayback();
    await setupMic();
    await connect(null);
    if (!S || S.ending) return;
    S.session.sendRealtimeInput({ text: KICKOFF });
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
  flushUser();
  flushModel();
  teardown();

  const durationSec = S.startedAt ? Math.min(SESSION_SECONDS, Math.round((Date.now() - S.startedAt) / 1000)) : 0;
  const transcript = S.transcript;
  const topic = S.topic;
  S = null;

  const userWords = transcript.filter((t) => t.role === "user").reduce((n, t) => n + wordCount(t.text), 0);
  if (!userWords && durationSec < 30) {
    show("home");
    toast("Session was too short to save.");
    return;
  }

  const entry = {
    id: Date.now().toString(36),
    date: new Date().toISOString(),
    topic: topic ? topic.title : "Free talk",
    emoji: topic ? topic.emoji : "💬",
    durationSec,
    transcript,
    summary: null,
    summaryUk: null,
  };
  upsertEntry(entry);
  openSummary(entry.id, "home");
  generateSummary(entry.id);
}

$("btn-end").addEventListener("click", () => endSession());

/* ---------------- summary ---------------- */

const view = { id: null, back: "home", uk: false };
const loading = new Set();
const translating = new Set();
const errors = {};

function openSummary(id, back) {
  view.id = id;
  view.back = back;
  view.uk = false;
  renderSummary();
  show("summary");
}

function renderSummary() {
  const e = getEntry(view.id);
  if (!e) { show(view.back); return; }
  const min = Math.max(1, Math.round(e.durationSec / 60));
  let card;
  if (e.summary) {
    const text = view.uk && e.summaryUk ? e.summaryUk : e.summary;
    const tLabel = translating.has(e.id) ? "Перекладаю…" : view.uk ? "Show in English" : "Перекласти українською";
    card = `<div class="card"><p class="summary-text">${esc(text)}</p></div>
      <div class="btn-row">
        <button class="btn" id="btn-translate" ${translating.has(e.id) ? "disabled" : ""}>${tLabel}</button>
      </div>`;
  } else if (loading.has(e.id)) {
    card = `<div class="card loading"><div class="spinner"></div>Analyzing your session…</div>`;
  } else {
    card = `<div class="card"><p class="summary-text">${esc(errors[e.id] ? friendlyError({ message: errors[e.id] }) : "Summary is not ready yet.")}</p></div>
      <div class="btn-row"><button class="btn" id="btn-retry">Generate summary</button></div>`;
  }

  const lines = (e.transcript || [])
    .map((t) => `<p class="line ${t.role === "user" ? "user" : ""}"><b>${t.role === "user" ? "You" : "Emma"}:</b> ${esc(t.text)}</p>`)
    .join("");

  $("summary-body").innerHTML = `
    <div class="meta">${e.emoji} ${esc(e.topic)} · ${fmtDate(e.date)} · ${min} min</div>
    ${card}
    ${lines ? `<details class="transcript"><summary>Show transcript</summary>${lines}</details>` : ""}
    <div class="btn-row"><button class="btn primary" id="btn-done">Done</button></div>
    <button class="link-danger" id="btn-delete">Delete this session</button>`;

  $("btn-done").onclick = () => show(view.back === "archive" ? (renderArchive(), "archive") : "home");
  $("btn-delete").onclick = () => {
    if (confirm("Delete this session from the archive?")) {
      deleteEntry(e.id);
      if (view.back === "archive") { renderArchive(); show("archive"); } else show("home");
    }
  };
  $("btn-retry") && ($("btn-retry").onclick = () => generateSummary(e.id));
  $("btn-translate") && ($("btn-translate").onclick = () => toggleTranslation(e.id));
}

async function generateSummary(id) {
  const e = getEntry(id);
  if (!e || loading.has(id)) return;
  loading.add(id);
  delete errors[id];
  if (view.id === id) renderSummary();
  try {
    const { summary } = await api("/api/summary", { transcript: e.transcript, topic: e.topic });
    patchEntry(id, { summary, summaryUk: null });
  } catch (err) {
    errors[id] = err.message;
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
    const { translation } = await api("/api/translate", { text: e.summary });
    patchEntry(id, { summaryUk: translation });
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
  $("archive-list").innerHTML = list
    .map(
      (e) => `<button class="card arch-item" data-id="${e.id}">
        <div class="arch-head"><span>${fmtDate(e.date)}</span><span>${Math.max(1, Math.round(e.durationSec / 60))} min</span></div>
        <div class="arch-topic">${e.emoji} ${esc(e.topic)}</div>
        <div class="arch-preview">${esc(e.summary || "Summary not generated yet — tap to create it")}</div>
      </button>`
    )
    .join("");
}

$("btn-archive").addEventListener("click", () => { renderArchive(); show("archive"); });
$("archive-list").addEventListener("click", (e) => {
  const item = e.target.closest(".arch-item");
  if (item) openSummary(item.dataset.id, "archive");
});

document.querySelectorAll("[data-back]").forEach((b) =>
  b.addEventListener("click", () => {
    if (b.closest("#screen-summary") && view.back === "archive") { renderArchive(); show("archive"); }
    else show(b.dataset.back);
  })
);

renderHomeStats();
