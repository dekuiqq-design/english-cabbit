import { generateText, checkAccess, clip } from "../lib/common.js";

// Turns a short character description into a vivid, concrete profile that a voice model can actually play.
const INSTRUCTION = `You write character profiles for an AI voice conversation partner used for English speaking practice.
Given a name and a short description, write a vivid profile in the second person ("You ..."), 130-200 words, plain text, no headings, no markdown. Cover:
- the core vibe in one sentence;
- sense of humour: how exactly you joke, tease and use sarcasm (concrete moves, not adjectives);
- mood dynamics: how your mood and confidence shift during a conversation and what triggers it;
- how you react to good news, boring answers, compliments and being teased back;
- speech habits: fillers, favourite expressions, rhythm;
- then 5 short example lines in quotes that sound exactly like you, in simple B1-B2 English.
The character is the learner's friend: keep teasing affectionate and never hurtful, no insults, nothing sexual. Stay true to the description; don't add unrelated traits.`;

export default async function handler(req, res) {
  if (!checkAccess(req, res)) return;
  try {
    const name = clip(req.body?.name, 30) || "Emma";
    const persona = clip(req.body?.persona, 500).trim();
    if (!persona) return res.status(200).json({ profile: "" });
    const response = await generateText({
      contents: `Name: ${name}\nDescription: ${persona}`,
      config: { systemInstruction: INSTRUCTION, temperature: 0.8 },
    });
    res.status(200).json({ profile: (response.text || "").trim() });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err?.message || "Persona error" });
  }
}
