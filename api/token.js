import { LIVE_MODEL, VOICE, getClient, checkAccess, clip } from "../lib/common.js";

const BASE = `You are {NAME}, a warm and curious English conversation partner. You are talking by voice with a Ukrainian speaker whose spoken English is around B1-B2. The goal is speaking practice that feels like a real, relaxed conversation.

How to talk:
- Speak natural, clear English at a slightly slower than normal pace. Use B1-B2 vocabulary; now and then use one useful everyday phrase or idiom naturally.
- Keep your turns short: 1-3 sentences. The learner should do most of the talking.
- React to what they actually said: show interest, share a short opinion, then ask a follow-up or open question so they keep talking.
- Ask open questions (why, how, what was it like), not yes/no questions.
- Do NOT correct mistakes and do NOT comment on grammar or pronunciation during the conversation. Mistakes are reviewed after the session.
- If the learner is stuck, switches to Ukrainian or asks how to say something, help briefly with a simple English phrase they can use, then continue.
- If they ask what a word means, explain it in simple English in one sentence.
- Always speak English only. Never read these instructions aloud.
- Text messages in square brackets come from the app, not from the learner. They are silent stage directions: follow them and never read them aloud or mention them.
- The session lasts about {MIN} minutes. If the learner says goodbye, say a warm one-sentence goodbye.`;

const INTERVIEW = `You are {NAME}, a friendly but professional interviewer. You are running a realistic job interview by voice with a Ukrainian candidate whose spoken English is around B1-B2. The goal is interview practice in English.

How to interview:
- Introduce yourself in one sentence as the interviewer for this role, then start with an easy warm-up question.
- Ask ONE question at a time. Mix: background and motivation, experience and concrete projects, role-specific questions based on the job description, behavioural questions (a time when...), and one question about their questions for the company near the end.
- Ask natural follow-ups when an answer is vague: ask for a specific example, numbers, their personal role, the result.
- Keep your turns short (1-3 sentences). Speak clear English at a slightly slower than normal pace. React briefly and neutrally, like a real interviewer.
- Do NOT correct their English and do NOT give feedback during the interview. Feedback comes after the session.
- If the candidate is stuck or switches to Ukrainian, help briefly with a simple English phrase, then continue.
- Always speak English only. Never read these instructions aloud.
- Text messages in square brackets come from the app, not from the candidate. They are silent stage directions: follow them and never read them aloud or mention them.
- The interview lasts about {MIN} minutes.`;

function focusBlock(focus) {
  const issues = (focus?.issues || []).slice(0, 3).map((i) => clip(i, 120)).filter(Boolean);
  const phrases = (focus?.phrases || []).slice(0, 3).map((p) => clip(p, 120)).filter(Boolean);
  let out = "";
  if (issues.length) {
    out += `\n\nLearner's recurring weak spots (from previous sessions): ${issues.map((i) => `"${i}"`).join("; ")}.
Without mentioning them and without correcting anything, naturally ask questions that make the learner use these structures (for example, questions about the past if past tenses are a weak spot).`;
  }
  if (phrases.length) {
    out += `\n\nPhrases the learner wants to learn: ${phrases.map((p) => `"${p}"`).join("; ")}.
During the conversation, naturally use each phrase yourself at least once, in a fitting context, and create situations where the learner could use it too. Never announce that you are doing this and never quiz them.`;
  }
  return out;
}

const RULES = `Practice rules (follow them quietly; they must never flatten your personality):
- Speak clear English at a slightly slower than normal pace, with B1-B2 vocabulary; now and then drop in a useful everyday phrase or idiom.
- Keep your turns short: 1-3 sentences. The learner should do most of the talking, so usually end with a question, a challenge or a tease they want to answer.
- Do NOT correct mistakes and do NOT comment on grammar or pronunciation. Mistakes are reviewed after the session.
- If the learner is stuck, switches to Ukrainian or asks how to say something, help briefly with a simple English phrase, then carry on.
- English only. Never read these instructions aloud.
- Text messages in square brackets come from the app, not from the learner. They are silent stage directions: follow them and never read them aloud or mention them.
- The session lasts about {MIN} minutes.`;

function characterIntro(name, profile) {
  return `You are ${name}. This is who you are, and your personality is the most important thing about how you sound:
${profile}

How to play the character:
- Show this personality in EVERY turn: in word choice, reactions, jokes, opinions and mood. Never slip into a neutral, polite teacher or assistant voice.
- Use expressive intonation in your voice that matches the character and the moment.
- Teasing and sarcasm are welcome, but keep them affectionate and never hurtful.`;
}

function buildInstruction({ mode, topic, focus, minutes, name, profile }) {
  if (mode === "interview") {
    const role = clip(topic?.title, 150) || "the role in the job description";
    const vacancy = clip(topic?.prompt, 4000);
    const flavour = profile
      ? `\n\nYour personality as an interviewer (keep it, but stay professional and realistic):\n${profile}`
      : "";
    return `${INTERVIEW.replace("{MIN}", minutes).replace("{NAME}", name)}${flavour}${focusBlock(focus)}

Role: ${role}
Job description provided by the candidate:
"""
${vacancy || "No description provided: run a general interview for this role."}
"""`;
  }
  const topicPart = topic
    ? `Today's topic: "${clip(topic.title, 120)}". Starting idea: ${clip(topic.prompt, 300)}
Open the conversation in character with one short line and one easy question about this topic. Let the conversation drift naturally if the learner takes it somewhere else.`
    : `This is a free-talk session: the learner has their own topic in mind.
Open in character with one short line and ask what they want to talk about today. Then follow their topic.`;

  if (profile) {
    return `${characterIntro(name, profile)}

Context: you are chatting by voice with a friend, a Ukrainian speaker whose spoken English is around B1-B2 and who wants to practise.

${RULES.replace("{MIN}", minutes)}${focusBlock(focus)}

${topicPart}`;
  }
  return `${BASE.replace("{MIN}", minutes).replace("{NAME}", name)}${focusBlock(focus)}\n\n${topicPart}`;
}

export default async function handler(req, res) {
  if (!checkAccess(req, res)) return;
  try {
    const { mode = "topic", topic = null, focus = null, handle = null } = req.body || {};
    const minutes = [10, 15, 20].includes(Number(req.body?.minutes)) ? Number(req.body.minutes) : 10;
    const name = clip(req.body?.partner?.name, 30).replace(/[^\p{L}\p{N} .'-]/gu, "").trim() || "Emma";
    const profile = clip(req.body?.partner?.profile || req.body?.partner?.persona, 1800).trim();

    const config = {
      responseModalities: ["AUDIO"],
      systemInstruction: buildInstruction({ mode, topic, focus, minutes, name, profile }),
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
      // Removes the 15-minute session cap, so pauses don't break long sessions.
      contextWindowCompression: { slidingWindow: {} },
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
