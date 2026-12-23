import type { ChannelTarget } from './channel-map.ts';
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
  source: 'offline-diagnostics' | 'offline-runbook' | 'llm';
};

/**
 * Answers booth & mixer questions 100% offline using live Qu-24 state + church booth runbook.
 * If ANTHROPIC_API_KEY is configured and online, falls back to Claude Haiku (read-only advisory)
 * for open-ended questions not covered by the built-in runbook.
 */
export async function answerBoothQuestion(
  question: string,
  ctx: QuestionContext,
): Promise<QuestionAnswer> {
  const q = question.trim();

  // 1. Live desk query: which channels are unmuted / live?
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
      .map((c) => {
        const db = getFaderDbText(ctx, c.ids[0]);
        return `${c.labelZh}(${c.ids.join('+').toUpperCase()}, ${db})`;
      })
      .join('、');
    const liveEn = live
      .map((c) => {
        const db = getFaderDbText(ctx, c.ids[0]);
        return `${c.labelEn} (${c.ids.join('+').toUpperCase()}, ${db})`;
      })
      .join(', ');
    return {
      source: 'offline-diagnostics',
      answerEn: `Live (${live.length}): ${liveEn}. Muted (${muted.length}): ${muted.map((c) => c.labelEn).join(', ') || 'none'}.`,
      answerZh: `目前開啟中（${live.length} 組）：${liveZh}。靜音中：${muted.map((c) => c.labelZh).join('、') || '無'}。`,
    };
  }

  // 2. Live desk query: alerts / balance / status
  if (/(警告|異常|提醒|平衡|狀態|alert|problem|issue|wrong|balance|status)/i.test(q)) {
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

  // 3. Runbook: Livestream / OBS / Mix 9-10 post-fader
  if (/(直播|obs|livestream|stream|mix\s*9|post[\s-]?fader)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'Livestream tip: Check on the Qu-24 whether Mix 9–10 (livestream bus) is Post-Fader or Pre-Fader. If Post-Fader, main FOH fader nudges also change the stream; if Pre-Fader, adjust Mix 9–10 sends directly on the desk and keep OBS input around -14 LUFS.',
      answerZh:
        '直播音量檢查：先在 Qu-24 確認直播母線（例如 Mix 9–10）是 Post-Fader 還是 Pre-Fader。若是 Post-Fader，推現場主推桿會連帶影響直播；若是 Pre-Fader，需到控台 Mix 9–10 單獨補量，並讓 OBS 峰值維持在 -12 到 -6 dB。',
    };
  }

  // 4. Runbook: Feedback / ringing
  if (/(回授|嘯叫|尖叫|feedback|ringing|howling)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'Feedback checklist: 1) Pull down the offending vocal/pulpit fader 2–3 dB immediately (or mute if unused). 2) Check if a second nearby mic was left unmuted. 3) On the Qu-24 desk, cut the ringing frequency on PEQ/GEQ (EQ is human-only for safety).',
      answerZh:
        '回授處理步驟：1) 先把該支麥克風推桿降 2–3 dB（若沒在使用直接靜音）；2) 檢查附近是否有多開的備用麥克風；3) 在 Qu-24 控台用 PEQ / GEQ 衰減嘯叫頻率（為安全起見，EQ 僅限人工在控台調整）。',
    };
  }

  // 5. Runbook: Clipping / red light / distortion
  if (/(破音|爆音|紅燈|clipping|clip|distort|peak)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn: `Current peak is ${ctx.qu.peak.toFixed(1)} dB. Clipping happens at the preamp stage—turning down the fader won't fix preamp clipping. Lower the physical Gain knob on the Qu-24 desk until peaks sit around -12 to -6 dB.`,
      answerZh: `目前偵測峰值為 ${ctx.qu.peak.toFixed(1)} dB。破音通常發生在前級輸入，拉低推桿無法消除前級破音，請直接在 Qu-24 控台調降該軌的 Gain 旋鈕，讓輸入峰值落在 -12 至 -6 dB。`,
    };
  }

  // 6. Runbook: Why can't AI change Gain / EQ / Phantom / Mute All?
  if (/(gain|eq|48v|phantom|幻象|增益|不能調|為什麼不|safety|安全)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'By church safety policy (CLAUDE.md), preamp Gain, +48V phantom power, EQ, routing, scene recall, Main LR master, and Mute All are human-only on the Qu-24 desk. AI only performs readback-verified mutes and bounded ±2 dB fader nudges with Undo.',
      answerZh:
        '依照教會安全規範（CLAUDE.md），前級 Gain、+48V 幻象電源、EQ、路由、場景載入、總輸出與「全部靜音」都只能由人工在 Qu-24 控台操作；音控執事只執行經過讀回確認的單軌靜音與 ±2 dB 微調（並支援一鍵還原）。',
    };
  }

  // 7. Runbook: Qu-24 TCP connection / Qu-Pad conflict
  if (/(連線|tcp|51325|qu-?pad|斷線|connect)/i.test(q)) {
    return {
      source: 'offline-runbook',
      answerEn:
        'Qu-24 TCP MIDI (port 51325) allows only ONE control client at a time. Close Qu-Pad/Qu-You on other iPads before connecting from the Mac mini, and verify all 31 channels sync before enabling live control.',
      answerZh:
        'Qu-24 的 TCP MIDI（埠 51325）同時只允許一個控制端連線。從 Mac mini 連線前請先關閉其他 iPad 的 Qu-Pad，連線後會先以唯讀同步全部 31 軌，確認無誤再點「啟用實體控制」。',
    };
  }

  // 8. Optional online LLM fallback (Claude Haiku) if ANTHROPIC_API_KEY is set
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (apiKey) {
    try {
      const llmReply = await askHaikuReadOnly(q, ctx, apiKey);
      if (llmReply) {
        return {
          source: 'llm',
          answerEn: llmReply,
          answerZh: llmReply,
        };
      }
    } catch {
      // Fall through cleanly to offline fallback
    }
  }

  return {
    source: 'offline-runbook',
    answerEn:
      'I am running in offline mode. I can answer live desk questions ("which channels are live?", "any alerts?"), booth troubleshooting (feedback, clipping, livestream Mix 9-10, Qu-24 TCP 51325), or execute safe mixer commands. Set ANTHROPIC_API_KEY to enable open-ended Claude Haiku Q&A when online.',
    answerZh:
      '目前為離線模式。你可以問我即時控台狀態（「現在哪幾軌沒靜音？」、「目前有什麼異常？」）、常見音控排解（回授、破音、直播 Mix 9-10、Qu-24 連線），或直接下控台指令。若連網時設定 ANTHROPIC_API_KEY，即可啟用線上 AI 深度問答。',
  };
}

function getFaderDbText(ctx: QuestionContext, id: string): string {
  const raw = ctx.qu.observed[id]?.raw;
  if (typeof raw !== 'number') return '--';
  const db = rawDb(raw);
  return db === null ? '--' : `${db.toFixed(1)} dB`;
}

async function askHaikuReadOnly(
  question: string,
  ctx: QuestionContext,
  apiKey: string,
): Promise<string | null> {
  const summary = ctx.channels
    .map((c) => {
      const obs = ctx.qu.observed[c.ids[0]];
      const db = typeof obs?.raw === 'number' ? rawDb(obs.raw)?.toFixed(1) : '--';
      return `${c.labelZh}/${c.labelEn} (${c.ids.join('+')}): ${obs?.muted ? 'MUTED' : 'LIVE'}, fader ${db} dB`;
    })
    .join('\n');

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-3-5-haiku-latest',
      max_tokens: 300,
      system:
        'You are 音控執事 (Sound Deacon), a calm, concise bilingual (Traditional Chinese & English) church sound booth assistant for an Allen & Heath Qu-24 mixer. Answer in the same language as the user. Never claim you modified Gain, EQ, +48V, routing, scene recall, or Main LR—those are human-only on the desk. Keep answers practical and short for a live volunteer.',
      messages: [
        {
          role: 'user',
          content: `Current Qu-24 state (phase=${ctx.qu.phase}, peak=${ctx.qu.peak.toFixed(1)} dB, alerts=${ctx.alerts.length}):\n${summary}\n\nQuestion: ${question}`,
        },
      ],
    }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    content?: { type: string; text?: string }[];
  };
  const text = data.content?.find((c) => c.type === 'text')?.text?.trim();
  return text || null;
}
