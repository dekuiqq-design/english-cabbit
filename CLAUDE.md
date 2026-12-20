# English Cabbit (EngCab) — project rules for Claude

Personal AI voice partner for practising spoken English (owner: a Ukrainian product designer, spoken English B1–B2).
Live app: https://english-cabbit.vercel.app — every push to `main` auto-deploys on Vercel (~1 min).
The owner writes in Ukrainian: reply in Ukrainian, keep answers structured and short; give detail when a task is clearly important.

## Stack
- Plain HTML/CSS/JS PWA, no framework, no build step: `index.html`, `style.css`, `app.js` (ES module), `topics.js`.
- Browser loads the Gemini SDK from `https://esm.sh/@google/genai@3.11.0`.
- Vercel serverless functions in `api/` (Node, ESM), shared helpers in `lib/common.js`. Function time limits in `vercel.json`.
- Voice: Gemini Live (`LIVE_MODEL`, default `gemini-3.8-live`) via one-use ephemeral tokens from `api/token.js` (apiVersion `v1alpha`; the whole Live config is locked inside the token).
- Text (summary, translation, character profile): `generateText()` in `lib/common.js` — retries, per-call timeouts, 50 s budget, fallback models (`TEXT_MODEL`, `TEXT_FALLBACKS`).
- Env vars on Vercel: `GEMINI_API_KEY` (required), `APP_PASSCODE` (optional gate, sent as `x-app-passcode`), optional `LIVE_MODEL`, `TEXT_MODEL`, `TEXT_FALLBACKS`, `VOICE_NAME` (default `Despina`).
- Gemini project is on the free tier: talking is unlimited per day; the text model allows ~20 requests/day (home screen meter counts them locally, resets at midnight Pacific).

## Files
- `api/token.js` — partner system prompt (conversation / character-first / interview), focus areas and target phrases, VAD (silence 1200 ms), session resumption, context compression.
- `api/summary.js` — JSON summary: paragraph, corrections, issues, improved, usedPhrases, interviewFeedback. No-op corrections are filtered out (`isRealFix`).
- `api/translate.js` — Ukrainian translation of summary texts. `api/persona.js` — expands a short character description into a detailed profile.
- `topics.js` — 203 topics `{emoji, title, prompt}`; `prompt` is a question to the user and the partner's opening idea. Avoid heavy/sensitive topics (politics, war, health).
- `app.js` — everything client-side: screens, tab bar, Live audio (mic worklet → 16 kHz PCM, playback 24 kHz), timer, pause/undo-end/auto-pause, summary, archive, focus areas, phrases, partner, holiday mode, daily-limit meter.

## Data (localStorage on the phone — keep these keys, changing them wipes user data)
`eb_sessions_v1` (archive), `eb_profile_v1` (focus areas + phrases), `eb_partner_v1` (photo/name/character/profile), `eb_interview_v1`, `eb_duration`, `eb_recent_topics`, `eb_text_usage`, `eb_passcode`.

## Product behaviour (agreed — don't change without asking)
- Session length 10 / 15 / 20 min (segmented control with a gliding thumb).
- Before a session: 3 random topics (recent 60 discussed topics skipped; shuffle never repeats within the picker) + Job interview (vacancy text) + Free talk.
- Partner never corrects during the talk; short turns; English only; bracketed `[...]` texts are silent stage directions from the app.
- Wrap-up signal at 15 s left, sent only in a pause (never while the partner or the user is speaking); up to 12 s overtime to finish a sentence.
- "End session" has a 5 s undo ("Keep talking"); app auto-pauses when hidden.
- Summary order: stats (words, talk share, day streak) → paragraph (+ Ukrainian translation) → corrections with "+ Learn" → focus areas → transcript.
- Tabs: Practice, Phrases, Focus areas, Archive. Bottom tab bar on touch devices; header icon buttons on mouse/trackpad devices.
- Holiday mode is automatic 1 Dec – 14 Jan (Santa hat, snow, snow cap on Start).

## Design rules
- Native iOS look (Human Interface Guidelines): nav bars, large titles, inset grouped lists, filled / tinted / plain buttons, SF Pro (system font), SF Rounded for numbers. Modern and minimal.
- Keep the palette (tokens at the top of `style.css`): background `#f5f4ef`, white surfaces, sage green accent. Use `--accent-fill` (#4a7d66) for filled buttons with white text, `--accent-text` (#3a6b55) for green text, `--accent-strong` for small text on tinted pills. Keep WCAG AA contrast (≥4.5:1 for normal text).
- Every interactive element gets a hover state (pointer devices only) and a pressed state (touch).
- Respect `prefers-reduced-motion`.
- Animations: CSS for simple ones; for complex motion (springs, staggered entrances, gestures, scroll) use the free Motion library (https://motion.dev, MIT) — load it only when needed. Don't use paid Motion+ / AI Kit.
- Brand: cat-bunny avatar (`logo.png`) + "EngCab" in the header on mobile and desktop.

## Workflow
- Test UI changes in a headless browser with stubbed `/api/*` and a fake `@google/genai` module before pushing; check screenshots.
- Commit small, descriptive messages; push to `main` (auto-deploys). Use a branch for risky experiments.
- Vercel MCP may be connected: use runtime logs/deployments to debug production errors.
- Not in scope for now: custom cloned voice (postponed), Spotify integration (prohibited by Spotify policy), displaying song lyrics (needs a paid licence).
