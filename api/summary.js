import { generateText, checkAccess, clip } from "../lib/common.js";

const INSTRUCTION = `You are an experienced, encouraging English teacher. You receive the transcript of a short spoken practice session between a learner (B1-B2, native Ukrainian) and an AI conversation partner.
The transcript comes from automatic speech recognition, so ignore punctuation, capitalization and obvious recognition glitches; judge only real grammar, vocabulary and phrasing issues in the LEARNER's lines.

Return JSON with these fields:
- "summary": ONE paragraph in English (80-130 words), addressed to the learner as "you": one sentence on overall fluency and what went well; the 2-3 most important issues, each with a short quoted example of what they said and the natural version; one concrete focus for next time. If "Known weak spots" are given, briefly say which of them improved or still appeared. Plain text, no markdown, no lists. If the learner said too little to judge, say so briefly.
- "corrections": up to 5 of the most useful corrections, each {"said": exact short fragment the learner said, "better": natural version}. Only real mistakes or clearly unnatural phrasing. "better" must actually change words or word order: never return a pair where "better" is the same as "said" or differs only in punctuation or capital letters. If there are fewer real mistakes, return fewer items (an empty list is fine).
- "issues": the recurring problem TYPES seen in this session (max 4), each {"label": short category name, "example": one fragment the learner said, "better": the corrected fragment}. Labels must be short and general, like "Past Simple vs Present", "Articles (a/the)", "Prepositions of time", "Word order in questions", "Third person -s", "Word choice". If a problem matches one of the "Known weak spots", reuse that label EXACTLY.
- "improved": labels from "Known weak spots" that the learner used CORRECTLY in this session at least once and did not get wrong. Empty if unsure.
- "usedPhrases": items from "Target phrases" that the learner actually said (or a close natural variant). Empty if none.
- "interviewFeedback": only for interview sessions: 2-4 sentences in English on the CONTENT of the answers (structure, concrete examples and results, clarity, what a strong answer would add). Empty string otherwise.`;

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    corrections: {
      type: "array",
      items: { type: "object", properties: { said: { type: "string" }, better: { type: "string" } }, required: ["said", "better"] },
    },
    issues: {
      type: "array",
      items: {
        type: "object",
        properties: { label: { type: "string" }, example: { type: "string" }, better: { type: "string" } },
        required: ["label", "example", "better"],
      },
    },
    improved: { type: "array", items: { type: "string" } },
    usedPhrases: { type: "array", items: { type: "string" } },
    interviewFeedback: { type: "string" },
  },
  required: ["summary", "corrections", "issues", "improved", "usedPhrases", "interviewFeedback"],
};

// Drop "corrections" that don't change anything (same words, only punctuation/case differs).
const normText = (s) => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
const isRealFix = (said, better) => normText(said) && normText(better) && normText(said) !== normText(better);

const list = (arr, max) => (Array.isArray(arr) ? arr : []).slice(0, max).map((x) => clip(x, 150)).filter(Boolean);

export default async function handler(req, res) {
  if (!checkAccess(req, res)) return;
  try {
    const { transcript = [], topic = "", mode = "topic", knownIssues = [], targetPhrases = [] } = req.body || {};
    const lines = (Array.isArray(transcript) ? transcript : [])
      .map((t) => `${t.role === "user" ? "Learner" : "Partner"}: ${clip(t.text, 2000)}`)
      .join("\n");

    const issues = list(knownIssues, 20);
    const phrases = list(targetPhrases, 10);
    const prompt = `Session type: ${mode === "interview" ? "job interview practice" : "conversation practice"}
Topic: ${clip(topic, 150) || "free talk"}
Known weak spots: ${issues.length ? issues.map((i) => `"${i}"`).join(", ") : "none yet"}
Target phrases: ${phrases.length ? phrases.map((p) => `"${p}"`).join(", ") : "none"}

Transcript:
${clip(lines, 40000)}`;

    const response = await generateText({
      contents: prompt,
      config: {
        systemInstruction: INSTRUCTION,
        temperature: 0.3,
        responseMimeType: "application/json",
        responseJsonSchema: SCHEMA,
      },
    });

    let data;
    try {
      data = JSON.parse(response.text || "{}");
    } catch {
      data = { summary: (response.text || "").trim() };
    }
    res.status(200).json({
      summary: String(data.summary || "").trim(),
      corrections: (Array.isArray(data.corrections) ? data.corrections : []).filter((c) => isRealFix(c?.said, c?.better)).slice(0, 5),
      issues: (Array.isArray(data.issues) ? data.issues : []).filter((i) => i?.label && isRealFix(i?.example, i?.better)).slice(0, 4),
      improved: Array.isArray(data.improved) ? data.improved : [],
      usedPhrases: Array.isArray(data.usedPhrases) ? data.usedPhrases : [],
      interviewFeedback: String(data.interviewFeedback || "").trim(),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err?.message || "Summary error" });
  }
}
