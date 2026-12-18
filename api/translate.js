import { TEXT_MODEL, getClient, checkAccess, clip } from "../lib/common.js";

const INSTRUCTION = `Translate each text in the "texts" array into natural Ukrainian. Keep quoted English example phrases (the learner's words and the corrected versions) in English inside quotes, so the learner sees the original examples. Return JSON {"translations": [...]} with the translations in the same order.`;

export default async function handler(req, res) {
  if (!checkAccess(req, res)) return;
  try {
    const { texts = [], text = "" } = req.body || {};
    const input = (Array.isArray(texts) && texts.length ? texts : [text]).slice(0, 5).map((t) => clip(t, 5000));
    const ai = getClient();
    const response = await ai.models.generateContent({
      model: TEXT_MODEL,
      contents: JSON.stringify({ texts: input }),
      config: {
        systemInstruction: INSTRUCTION,
        temperature: 0.2,
        responseMimeType: "application/json",
        responseJsonSchema: {
          type: "object",
          properties: { translations: { type: "array", items: { type: "string" } } },
          required: ["translations"],
        },
      },
    });
    const data = JSON.parse(response.text || "{}");
    const translations = Array.isArray(data.translations) ? data.translations.map((t) => String(t).trim()) : [];
    res.status(200).json({ translations, translation: translations[0] || "" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err?.message || "Translation error" });
  }
}
