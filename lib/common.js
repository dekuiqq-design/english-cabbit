import { GoogleGenAI } from "@google/genai";

export const LIVE_MODEL = process.env.LIVE_MODEL || "gemini-3.8-live";
export const TEXT_MODEL = process.env.TEXT_MODEL || "gemini-3.6-flash";
// Tried in order if the main model is overloaded (503) or out of free quota (429).
export const TEXT_FALLBACKS = (process.env.TEXT_FALLBACKS || "gemini-3.5-flash-lite,gemini-3.8-flash")
  .split(",").map((m) => m.trim()).filter(Boolean);
export const VOICE = process.env.VOICE_NAME || "Despina";

export function getClient(opts = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set in Vercel environment variables");
  return new GoogleGenAI({ apiKey, ...opts });
}

// Optional protection: if APP_PASSCODE is set in Vercel, every request must send it.
export function checkAccess(req, res) {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Method not allowed" });
    return false;
  }
  const pass = process.env.APP_PASSCODE;
  if (pass && req.headers["x-app-passcode"] !== pass) {
    res.status(401).json({ error: "passcode" });
    return false;
  }
  return true;
}

export function clip(value, max) {
  return String(value ?? "").slice(0, max);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const retryable = (err) => /\b(429|500|502|503|504)\b|UNAVAILABLE|RESOURCE_EXHAUSTED|overloaded|high demand|INTERNAL/i.test(String(err?.message || err));

// generateContent with retries, per-call timeouts and model fallback, so a busy or slow
// model doesn't break summaries. Stays inside Vercel's function time limit.
export async function generateText(params, budgetMs = 50000) {
  const ai = getClient();
  const models = [TEXT_MODEL, ...TEXT_FALLBACKS.filter((m) => m !== TEXT_MODEL)];
  const deadline = Date.now() + budgetMs;
  let lastErr;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const left = deadline - Date.now();
      if (left < 6000) throw lastErr || new Error("Gemini is overloaded (timeout)");
      // First model gets more time; fallbacks are faster models.
      const timeout = Math.min(left - 1000, model === TEXT_MODEL ? 22000 : 15000);
      try {
        return await ai.models.generateContent({
          ...params,
          model,
          config: { ...(params.config || {}), abortSignal: AbortSignal.timeout(timeout) },
        });
      } catch (err) {
        lastErr = err?.name === "TimeoutError" || err?.name === "AbortError" ? new Error(`503 ${model} timed out`) : err;
        console.warn(`generateContent failed on ${model} (attempt ${attempt + 1}):`, String(lastErr?.message || lastErr).slice(0, 200));
        if (!retryable(lastErr)) break; // e.g. unknown model: go straight to the next one
        if (/timed out/.test(lastErr.message)) break; // slow model: try the next one instead of waiting again
        if (attempt === 0) await sleep(1500);
      }
    }
  }
  throw lastErr;
}
