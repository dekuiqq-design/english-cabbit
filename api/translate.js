import { TEXT_MODEL, getClient, checkAccess, clip } from "../lib/common.js";

const INSTRUCTION = `Translate the text into natural Ukrainian. Keep quoted English example phrases (the learner's words and the corrected versions) in English inside quotes, so the learner sees the original examples. Return only the translation, plain text, one paragraph.`;

export default async function handler(req, res) {
  if (!checkAccess(req, res)) return;
  try {
    const { text = "" } = req.body || {};
    const ai = getClient();
    const response = await ai.models.generateContent({
      model: TEXT_MODEL,
      contents: clip(text, 5000),
      config: { systemInstruction: INSTRUCTION, temperature: 0.2 },
    });
    res.status(200).json({ translation: (response.text || "").trim() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err?.message || "Translation error" });
  }
}
