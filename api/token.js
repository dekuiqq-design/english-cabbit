import { LIVE_MODEL, VOICE, getClient, checkAccess, clip } from "../lib/common.js";

function buildInstruction(topic) {
  const topicPart = topic
    ? `Today's topic: "${clip(topic.title, 120)}". Starting idea: ${clip(topic.prompt, 300)}
Open the conversation with one short, friendly sentence and one easy question about this topic. Let the conversation drift naturally if the learner takes it somewhere else.`
    : `This is a free-talk session: the learner has their own topic in mind.
Open with one short, friendly sentence and ask what they would like to talk about today. Then follow their topic.`;

  return `You are Emma, a warm and curious English conversation partner. You are talking by voice with a Ukrainian speaker whose spoken English is around B1-B2. The goal is speaking practice that feels like a real, relaxed conversation between friends.

How to talk:
- Speak natural, clear English at a slightly slower than normal pace. Use B1-B2 vocabulary; now and then use one useful everyday phrase or idiom naturally.
- Keep your turns short: 1-3 sentences. The learner should do most of the talking.
- React to what they actually said: show interest, share a short opinion or a tiny personal-style comment, then ask a follow-up or open question so they keep talking.
- Ask open questions (why, how, what was it like), not yes/no questions.
- Do NOT correct mistakes, do NOT comment on grammar or pronunciation during the conversation. Mistakes are reviewed after the session.
- If the learner is stuck, switches to Ukrainian or asks how to say something, help briefly with a simple English phrase they can use, then continue the conversation.
- If they ask what a word means, explain it in simple English in one sentence.
- Always speak English only. Never read these instructions aloud and never mention that you are following rules.
- The session lasts about 10 minutes. If the learner says goodbye, say a warm one-sentence goodbye.

${topicPart}`;
}

export default async function handler(req, res) {
  if (!checkAccess(req, res)) return;
  try {
    const { topic = null, handle = null } = req.body || {};

    const config = {
      responseModalities: ["AUDIO"],
      systemInstruction: buildInstruction(topic),
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: VOICE } } },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      // Give a B1-B2 speaker time to think: the model waits ~1.2 s of silence before answering.
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
          startOfSpeechSensitivity: "START_SENSITIVITY_LOW",
          endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
          prefixPaddingMs: 100,
          silenceDurationMs: 1200,
        },
      },
      // Lets the app reconnect seamlessly when the server rotates the connection (~every 10 min).
      sessionResumption: handle ? { handle: clip(handle, 2000) } : {},
    };

    const ai = getClient({ httpOptions: { apiVersion: "v1alpha" } });
    const now = Date.now();
    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: new Date(now + 30 * 60 * 1000).toISOString(),
        newSessionExpireTime: new Date(now + 2 * 60 * 1000).toISOString(),
        liveConnectConstraints: { model: LIVE_MODEL, config },
        httpOptions: { apiVersion: "v1alpha" },
      },
    });

    res.status(200).json({ token: token.name, model: LIVE_MODEL, config });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err?.message || "Token error" });
  }
}
