import { TEXT_MODEL, getClient, checkAccess, clip } from "../lib/common.js";

const INSTRUCTION = `You are an experienced, encouraging English teacher. You receive the transcript of a short spoken practice session between a learner (B1-B2, native Ukrainian) and an AI conversation partner.
The transcript comes from automatic speech recognition, so ignore punctuation, capitalization and obvious recognition glitches; judge only real grammar, vocabulary and phrasing issues.

Write exactly ONE paragraph in English (80-130 words), addressed to the learner as "you":
1. One sentence on overall fluency and what went well.
2. The 2-3 most important recurring issues (grammar, word choice, unnatural phrasing). For each, quote a short example of what the learner said and give the natural version, like: you said "I am agree", better: "I agree".
3. One concrete thing to focus on next time.

If the learner said too little to judge, say so in one or two sentences and suggest speaking more next time.
Plain text only: no markdown, no lists, no headings.`;

export default async function handler(req, res) {
  if (!checkAccess(req, res)) return;
  try {
    const { transcript = [], topic = "" } = req.body || {};
    const lines = (Array.isArray(transcript) ? transcript : [])
      .map((t) => `${t.role === "user" ? "Learner" : "Partner"}: ${clip(t.text, 2000)}`)
      .join("\n");

    const ai = getClient();
    const response = await ai.models.generateContent({
      model: TEXT_MODEL,
      contents: `Topic: ${clip(topic, 150) || "free talk"}\n\nTranscript:\n${clip(lines, 40000)}`,
      config: { systemInstruction: INSTRUCTION, temperature: 0.4 },
    });

    res.status(200).json({ summary: (response.text || "").trim() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err?.message || "Summary error" });
  }
}
