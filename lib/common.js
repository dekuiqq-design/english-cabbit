import { GoogleGenAI } from "@google/genai";

export const LIVE_MODEL = process.env.LIVE_MODEL || "gemini-3.8-live";
export const TEXT_MODEL = process.env.TEXT_MODEL || "gemini-3.5-flash";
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
