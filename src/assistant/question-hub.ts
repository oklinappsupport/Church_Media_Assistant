import type { ChannelTarget } from './channel-map.ts';
import type { ApprovedAction } from './safety-guard.ts';
import type { MonitorAlert } from '../qu/balance-monitor.ts';
import type { QuSessionState } from '../qu/qu-session.ts';
import { rawDb } from '../qu/qu-protocol.ts';

export type QuestionContext = {
  qu: QuSessionState;
  channels: ChannelTarget[];
  alerts: MonitorAlert[];
  hold: boolean;
};

export type QuestionAnswer = {
  answerEn: string;
  answerZh: string;
  proposedAction?: ApprovedAction;
  source:
    | 'offline-diagnostics'
    | 'offline-runbook'
    | 'offline-tone-advisor'
    | 'gemini'
    | 'ollama'
    | 'claude';
};

/**
 * Answers booth, tone/EQ, and mixer questions.
 * Priority:
 *  1) Live deterministic desk queries (which channels are live, active alerts)
 *  2) Online/local LLM when configured (GEMINI_API_KEY -> OLLAMA_MODEL -> ANTHROPIC_API_KEY)
 *     so nuanced tone questions ("鋼琴高音刺耳", "女生聲音偏扁", "主領 ch10 要厚一點") get rich Qu-24 coaching!
 *  3) Offline built-in Qu-24 PEQ/Tone Advisor + Church Booth Runbook (100% offline fallback).
 */
export async function answerBoothQuestion(
  question: string,
  ctx: QuestionContext,
): Promise<QuestionAnswer> {
  const q = question.trim();

  // 1. Instant live desk diagnostics (always deterministic & exact)
  if (/(哪幾軌|哪一軌|開著|沒靜音|開啟|unmuted|live\s+channels|which\s+channels)/i.test(q)) {
    const live = ctx.channels.filter((ch) =>
      ch.ids.some((id) => ctx.qu.observed[id]?.muted === false),
    );
    const muted = ctx.channels.filter((ch) =>
      ch.ids.every((id) => ctx.qu.observed[id]?.muted !== false),
    );
    if (!live.length) {
      return {
        source: 'offline-diagnostics',
        answerEn: 'All configured channels are currently MUTED.',
        answerZh: '目前所有設定的頻道都是靜音狀態。',
      };
    }
    const liveZh = live
      .map((c) => `${c.labelZh}(${c.ids.join('+').toUpperCase()}, ${getFaderDbText(ctx, c.ids[0])})`)
      .join('、');
    const liveEn = live
      .map((c) => `${c.labelEn} (${c.ids.join('+').toUpperCase()}, ${getFaderDbText(ctx, c.ids[0])})`)
      .join(', ');
    return {
      source: 'offline-diagnostics',
      answerEn: `Live (${live.length}): ${liveEn}. Muted (${muted.length}): ${muted.map((c) => c.labelEn).join(', ') || 'none'}.`,
      answerZh: `目前開啟中（${live.length} 組）：${liveZh}。靜音中：${muted.map((c) => c.labelZh).join('、') || '無'}。`,
    };
  }

  if (/(警告|異常|提醒|平衡|狀態|alert|problem|issue|wrong|balance|status)/i.test(q) && !/(刺耳|扁|厚|悶|糊)/i.test(q)) {
    if (!ctx.alerts.length) {
      return {
        source: 'offline-diagnostics',
        answerEn: `No active alerts. Peak is ${ctx.qu.peak.toFixed(1)} dB and Qu-24 phase is "${ctx.qu.phase}".`,
        answerZh: `目前沒有異常提醒。總峰值 ${ctx.qu.peak.toFixed(1)} dB，控台狀態：${ctx.qu.phase}。`,
      };
    }
    return {
      source: 'offline-diagnostics',
      answerEn: `Active alerts (${ctx.alerts.length}): ${ctx.alerts.map((a) => `${a.titleEn} (${a.detailEn})`).join(' | ')}`,
      answerZh: `目前有 ${ctx.alerts.length} 個提醒：${ctx.alerts.map((a) => `${a.titleZh}（${a.detailZh}）`).join('；')}`,
    };
  }

  // 2. Try configured LLM first for nuanced sound engineering / tone / EQ coaching
  //    AND optional safe whitelisted action execution (mute / ±2 dB fader / cue mode).
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const reply = await askGeminiReadOnly(q, ctx, geminiKey);
    if (reply) {
      const { cleanText, action } = extractEmbeddedAction(reply);
      return {
        source: 'gemini',
        answerEn: cleanText,
        answerZh: cleanText,
        proposedAction: action,
      };
    }
  }

  const ollamaModel = process.env.OLLAMA_MODEL?.trim();
  if (ollamaModel) {
    const reply = await askOllamaReadOnly(q, ctx, ollamaModel);
    if (reply) return { source: 'ollama', answerEn: reply, answerZh: reply };
  }

  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (anthropicKey) {
    const reply = await askHaikuReadOnly(q, ctx, anthropicKey);
    if (reply) return { source: 'claude', answerEn: reply, answerZh: reply };
  }

  // 3. Offline Qu-24 Tone / PEQ Advisor (zero-internet fallback for real church tone issues!)
  if (/(刺耳|太尖|尖銳|harsh|piercing|shrill)/i.test(q)) {
    return {
      source: 'offline-tone-advisor',
      answerEn:
        'Harsh/piercing tone (Qu-24 PEQ tip): Select that channel → Processing → PEQ. Sweep HM (High-Mid) around 2.5–4 kHz with medium Q (width ~2.5) and cut -2 to -3.5 dB. For piano, also check 3–5 kHz; for vocals, check 3 kHz.',
      answerZh:
        '高音刺耳（Qu-24 PEQ 調整建議）：點選該軌 → Processing → PEQ，把 High-Mid (HM) 頻率轉到 2.5–4 kHz（寬度 Q 設中窄），衰減 -2 到 -3.5 dB。鋼琴特別常卡在 3–4.5 kHz；人聲常卡在 2.8–3.5 kHz（EQ 需在控台人工微調）。',
    };
  }

  if (/(偏扁|太扁|單薄|厚一點|更厚|暖一點|thin|flat|warmer|fuller|body)/i.test(q)) {
    return {
      source: 'offline-tone-advisor',
      answerEn:
        'Thin vocal / needs more warmth (Qu-24 PEQ tip): 1) Check HPF isn’t set too high (keep around 100–120 Hz for female vocal, 80–100 Hz for male). 2) On PEQ Low-Mid (LM), gently boost +1.5 to +2.5 dB around 200–320 Hz for body. 3) If it still sounds nasal/flat, cut -1.5 dB around 1–1.5 kHz.',
      answerZh:
        '聲音偏扁 / 想要厚一點（Qu-24 PEQ 調整建議）：1) 先確認 HPF（高通濾波）沒切太高——女聲建議 100–120 Hz、男聲 80–100 Hz；2) 在 PEQ 的 Low-Mid (LM) 約 200–320 Hz 溫和補 +1.5 ~ +2.5 dB 增加厚實度；3) 若聽起來鼻音重或發扁，可在 1–1.5 kHz 小幅衰減 -1.5 dB。',
    };
  }

  if (/(太悶|太糊|糊糊|濁|渾濁|muddy|boxy|boomy)/i.test(q)) {
    return {
      source: 'offline-tone-advisor',
      answerEn:
        'Muddy/boxy sound (Qu-24 PEQ tip): Engage HPF (100 Hz vocals/guitar, 80 Hz keys), cut -2 to -3 dB around 250–400 Hz on LM, and optionally add +1.5 dB shelf at 8–10 kHz for clarity.',
      answerZh:
        '聲音太悶 / 糊糊的（Qu-24 PEQ 調整建議）：開啟 HPF（人聲/吉他約 100 Hz、鍵盤約 80 Hz），在 PEQ Low-Mid 約 250–400 Hz 衰減 -2 ~ -3 dB 去掉渾濁感，必要時在 HF 8–10 kHz 輕補 +1.5 dB 增加清晰度。',
    };
  }

  // 4. Offline Booth Runbook
  if (/(直播|obs|livestream|stream|mix\s*9|post[\s-]?fader)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'Livestream tip: Check on the Qu-24 whether Mix 9–10 (livestream bus) is Post-Fader or Pre-Fader. If Post-Fader, main FOH fader nudges also change the stream; if Pre-Fader, adjust Mix 9–10 sends directly on the desk and keep OBS input around -14 LUFS.',
      answerZh:
        '直播音量檢查：先在 Qu-24 確認直播母線（例如 Mix 9–10）是 Post-Fader 還是 Pre-Fader。若是 Post-Fader，推現場主推桿會連帶影響直播；若是 Pre-Fader，需到控台 Mix 9–10 單獨補量，並讓 OBS 峰值維持在 -12 到 -6 dB。',
    };
  }

  if (/(回授|嘯叫|尖叫|feedback|ringing|howling)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'Feedback checklist: 1) Pull down the offending vocal/pulpit fader 2–3 dB immediately (or mute if unused). 2) Check if a second nearby mic was left unmuted. 3) On the Qu-24 desk, cut the ringing frequency on PEQ/GEQ.',
      answerZh:
        '回授處理步驟：1) 先把該支麥克風推桿降 2–3 dB（若沒在使用直接靜音）；2) 檢查附近是否有多開的備用麥克風；3) 在 Qu-24 控台用 PEQ / GEQ 衰減嘯叫頻率。',
    };
  }

  if (/(破音|爆音|紅燈|clipping|clip|distort|peak)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn: `Current peak is ${ctx.qu.peak.toFixed(1)} dB. Clipping happens at the preamp stage—lower the physical Gain knob on the Qu-24 desk until peaks sit around -12 to -6 dB.`,
      answerZh: `目前偵測峰值為 ${ctx.qu.peak.toFixed(1)} dB。破音通常發生在前級輸入，拉低推桿無法消除前級破音，請直接在 Qu-24 控台調降該軌的 Gain 旋鈕，讓輸入峰值落在 -12 至 -6 dB。`,
    };
  }

  if (/(gain|eq|48v|phantom|幻象|增益|不能調|為什麼不|safety|安全)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'By church safety policy (CLAUDE.md), preamp Gain, +48V phantom power, EQ, routing, scene recall, Main LR master, and Mute All are human-only on the Qu-24 desk. AI guides you on exact frequencies/dB while only automating safe mutes and ±2 dB nudges.',
      answerZh:
        '依照教會安全規範（CLAUDE.md），前級 Gain、+48V 幻象電源、EQ、路由、場景載入、總輸出與「全部靜音」都只能由人工在 Qu-24 控台操作；音控執事會給你精準的調音頻段建議，並只自動執行讀回確認的靜音與 ±2 dB 微調。',
    };
  }

  if (/(連線|tcp|51325|qu-?pad|斷線|connect)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'Qu-24 TCP MIDI (port 51325) allows only ONE control client at a time. Close Qu-Pad/Qu-You on other iPads before connecting, and verify all 31 channels sync before enabling live control.',
      answerZh:
        'Qu-24 的 TCP MIDI（埠 51325）同時只允許一個控制端連線。連線前請先關閉其他 iPad 的 Qu-Pad，連線後會先以唯讀同步全部 31 軌，確認無誤再點「啟用實體控制」。',
    };
  }

  return {
    source: 'offline-runbook',
    answerEn:
      'Running in offline mode. I can answer live desk questions, EQ/tone tips (harsh, thin, muddy), and booth troubleshooting. Set GEMINI_API_KEY (free at aistudio.google.com) or OLLAMA_MODEL for open-ended AI coaching.',
    answerZh:
      '目前為離線模式。你可以問我即時控台狀態、音色 EQ 建議（刺耳、偏扁、要厚一點、太悶）、或回授/直播排解。設定 GEMINI_API_KEY 或本地 OLLAMA_MODEL 即可啟用完整 AI 音控顧問。',
  };
}

function getFaderDbText(ctx: QuestionContext, id: string): string {
  const raw = ctx.qu.observed[id]?.raw;
  if (typeof raw !== 'number') return '--';
  const db = rawDb(raw);
  return db === null ? '--' : `${db.toFixed(1)} dB`;
}

function buildSystemPrompt() {
  return (
    'You are 音控執事 (Sound Deacon), a calm, practical, bilingual (Traditional Chinese & English) church live-sound & lighting assistant for an Allen & Heath Qu-24 mixer and QLC+ lighting rig. ' +
    'Reply in the same language as the user (default Traditional Chinese zh-TW). ' +
    'When asked about tone/EQ/compressor problems (e.g. harsh piano, thin female vocal, needing warmth), give concrete Qu-24 PEQ / HPF / Compressor numbers (Hz, dB, Q) and remind that EQ/Gain/Compressor are adjusted by hand on the Qu-24 screen (safety rule). ' +
    'HOWEVER, if the user is asking for a safe mixer/lighting adjustment that you CAN execute directly (channel mute/unmute, ±1 or ±2 dB fader nudge, sermon/worship mode, or undo), explain concisely what you are doing AND append a single JSON line at the very end wrapped in <ACTION>{...}</ACTION> using ONLY one of these schemas:\n' +
    '- {"type":"mute","ids":["ch1"],"muted":false,"labelEn":"Unmute Pastor","labelZh":"取消靜音：牧師麥克風"}\n' +
    '- {"type":"nudge_fader","ids":["ch9","ch10"],"deltaDb":-2,"labelEn":"Keys -2 dB","labelZh":"鋼琴 -2 dB"}\n' +
    '- {"type":"scene_cue","cue":"sermon","labelEn":"Sermon mode","labelZh":"講道模式"}\n' +
    '- {"type":"undo"}\n' +
    'Rules: deltaDb MUST be between -2 and +2; NEVER output <ACTION> for Gain, EQ, +48V, routing, scene recall, Main LR, or Mute All. Keep replies concise (3-5 short bullets max).'
  );
}

export function extractEmbeddedAction(rawText: string): {
  cleanText: string;
  action?: ApprovedAction;
} {
  const match = rawText.match(/<ACTION>\s*(\{[\s\S]*?\})\s*<\/ACTION>/i);
  if (!match) return { cleanText: rawText.trim() };
  const cleanText = rawText.replace(match[0], '').trim();
  try {
    const parsed = JSON.parse(match[1]) as ApprovedAction;
    if (
      parsed &&
      typeof parsed === 'object' &&
      ['mute', 'nudge_fader', 'scene_cue', 'undo'].includes(parsed.type)
    ) {
      return { cleanText, action: parsed };
    }
  } catch {
    // Ignore malformed action JSON; return clean advice text only
  }
  return { cleanText };
}

function buildUserContextPrompt(question: string, ctx: QuestionContext) {
  const summary = ctx.channels
    .map((c) => {
      const obs = ctx.qu.observed[c.ids[0]];
      const db = typeof obs?.raw === 'number' ? rawDb(obs.raw)?.toFixed(1) : '--';
      return `${c.labelZh}/${c.labelEn} (${c.ids.join('+')}): ${obs?.muted ? 'MUTED' : 'LIVE'}, fader ${db} dB`;
    })
    .join('\n');
  return `Live Qu-24 state (phase=${ctx.qu.phase}, peak=${ctx.qu.peak.toFixed(1)} dB, alerts=${ctx.alerts.length}):\n${summary}\n\nQuestion: ${question}`;
}

async function askGeminiReadOnly(
  question: string,
  ctx: QuestionContext,
  apiKey: string,
): Promise<string | null> {
  const model = process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash-lite';
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
    contents: [{ role: 'user', parts: [{ text: buildUserContextPrompt(question, ctx) }] }],
    generationConfig: { maxOutputTokens: 600, temperature: 0.4 },
  });

  const urls = [
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
    `https://aiplatform.googleapis.com/v1/publishers/google/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
  ];

  for (const url of urls) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      });
      if (!res.ok) continue;
      const data = (await res.json()) as {
        candidates?: {
          content?: { parts?: { text?: string; thought?: boolean }[] };
        }[];
      };
      const text = data.candidates?.[0]?.content?.parts
        ?.filter((p) => !p.thought && typeof p.text === 'string')
        .map((p) => p.text || '')
        .join('')
        .trim();
      if (text) return text;
    } catch {
      // Try next endpoint or fall back to offline advisor
    }
  }
  return null;
}

async function askOllamaReadOnly(
  question: string,
  ctx: QuestionContext,
  model: string,
): Promise<string | null> {
  const host = process.env.OLLAMA_HOST?.trim() || 'http://127.0.0.1:11434';
  try {
    const res = await fetch(`${host}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          { role: 'system', content: buildSystemPrompt() },
          { role: 'user', content: buildUserContextPrompt(question, ctx) },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { message?: { content?: string } };
    return data.message?.content?.trim() || null;
  } catch {
    return null;
  }
}

async function askHaikuReadOnly(
  question: string,
  ctx: QuestionContext,
  apiKey: string,
): Promise<string | null> {
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-3-5-haiku-latest',
        max_tokens: 400,
        system: buildSystemPrompt(),
        messages: [
          { role: 'user', content: buildUserContextPrompt(question, ctx) },
        ],
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      content?: { type: string; text?: string }[];
    };
    return data.content?.find((c) => c.type === 'text')?.text?.trim() || null;
  } catch {
    return null;
  }
}
