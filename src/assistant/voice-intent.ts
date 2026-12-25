import {
  DEFAULT_CHANNEL_MAP,
  findTargetByText,
  type ChannelTarget,
} from './channel-map.ts';
import {
  DEFAULT_LIGHT_SCENES,
  findLightSceneByText,
  type LightSceneConfig,
} from '../lighting/qlc-controller.ts';
import {
  checkForbiddenText,
  validateAction,
  type ApprovedAction,
  type SafetyDecision,
} from './safety-guard.ts';

export const DEFAULT_ASSISTANT_NAME = '音控執事';

export const DEFAULT_WAKE_WORDS = [
  '音控執事',
  // Common zh-TW ASR homophones / slips for "音控執事"
  '音空執事',
  '銀控執事',
  '音控值事',
  '音控職事',
  '音控指事',
  '音控直事',
  '因控執事',
  // English fallbacks
  'hey deacon',
  'hey sound',
  'hey booth',
];

export type WakeDetectionResult = {
  triggered: boolean;
  matchedWakeWord?: string;
  commandText: string;
};

/**
 * Checks whether a spoken transcript contains the wake word (default: "小侯弟兄")
 * and returns the trailing command/question text.
 */
export function extractWakeCommand(
  transcript: string,
  wakeWords: string[] = DEFAULT_WAKE_WORDS,
): WakeDetectionResult {
  const clean = transcript.trim();
  const lower = clean.toLowerCase();

  for (const rawWake of wakeWords) {
    const wake = rawWake.trim();
    if (!wake) continue;
    const idx = lower.indexOf(wake.toLowerCase());
    if (idx !== -1) {
      const after = clean
        .slice(idx + wake.length)
        .replace(/^[\s,，。、：:！!？?]+/, '')
        .trim();
      return {
        triggered: true,
        matchedWakeWord: wake,
        commandText: after,
      };
    }
  }
  return { triggered: false, commandText: clean };
}

export type ParseIntentResult =
  | {
      kind: 'action';
      decision: SafetyDecision;
    }
  | {
      kind: 'question';
      questionText: string;
    }
  | {
      kind: 'wake_only';
      replyEn: string;
      replyZh: string;
    }
  | {
      kind: 'unknown';
      replyEn: string;
      replyZh: string;
    };

/**
 * Deterministic bilingual (zh-TW + English) command & question router.
 * Works 100% offline with zero LLM latency.
 */
export function parseVoiceCommand(
  commandText: string,
  channelMap: ChannelTarget[] = DEFAULT_CHANNEL_MAP,
  lightScenes: LightSceneConfig[] = DEFAULT_LIGHT_SCENES,
): ParseIntentResult {
  const text = commandText.trim();
  if (!text) {
    return {
      kind: 'wake_only',
      replyEn: "Yes, Sound Deacon here—I'm listening.",
      replyZh: '音控執事在，請說！',
    };
  }

  // 1. Detect explicit questions OR tone/EQ sound-advice requests FIRST
  //    (e.g. "鋼琴高音刺耳", "女生聲音有點扁", "主領聲音要厚一點", "為什麼不能調 Gain?")
  const isQuestion =
    /[?？]$/.test(text) ||
    /^(why|how|what|which|who|where|is\s+the|are\s+the|can\s+you)\b/i.test(text) ||
    /(為什麼|怎麼|如何|哪幾軌|哪一軌|有哪些|什麼意思|有沒有|現在幾|怎麼辦|請問|幫我查)/i.test(
      text,
    ) ||
    /(刺耳|太尖|太扁|偏扁|單薄|厚一點|更厚|太悶|太糊|糊糊的|濁|齒音|毛邊|太乾|回音|空間感|建議|harsh|thin|muddy|boxy|warmer|fuller|brighter|sibilan)/i.test(
      text,
    );

  if (isQuestion) {
    return { kind: 'question', questionText: text };
  }

  // 2. Check hard-blocked safety action requests (gain, phantom, EQ, routing, mute-all)
  const blocked = checkForbiddenText(text);
  if (blocked) {
    return { kind: 'action', decision: blocked };
  }

  // 3. Undo (lighting-specific or mixer undo)
  if (/(還原燈光|恢復燈光|燈光還原|undo\s+light)/i.test(text)) {
    return {
      kind: 'action',
      decision: validateAction({ type: 'light_undo' }),
    };
  }
  if (/\b(undo|revert|cancel\s+last)\b|還原|復原|退回|取消剛剛|剛才那個取消/i.test(text)) {
    return {
      kind: 'action',
      decision: validateAction({ type: 'undo' }),
    };
  }

  // 4. Hold / Resume automation
  if (/\b(hold|pause|freeze|stop\s*auto)\b|暫停|先停|停止自動|凍結/i.test(text)) {
    return {
      kind: 'action',
      decision: validateAction({ type: 'hold', active: true }),
    };
  }
  if (/\b(resume|continue|unhold)\b|恢復|繼續監控/i.test(text)) {
    return {
      kind: 'action',
      decision: validateAction({ type: 'hold', active: false }),
    };
  }

  // 5. Status / balance check
  if (/\b(status|check\s*(sound|balance|levels?)|how.*sound)\b|狀態|檢查聲音|平衡怎麼樣|現在怎麼樣/i.test(text)) {
    return {
      kind: 'action',
      decision: validateAction({ type: 'status' }),
    };
  }

  // 6. Quick service cue modes (Sermon / Worship)
  if (/(講道模式|切換講道|進入講道|sermon\s*mode|switch\s*to\s*sermon)/i.test(text)) {
    return {
      kind: 'action',
      decision: validateAction({
        type: 'scene_cue',
        cue: 'sermon',
        labelEn: 'Sermon mode (Pastor ON, Band MUTED)',
        labelZh: '講道模式（開牧師、靜音敬拜團）',
      }),
    };
  }
  if (/(敬拜模式|切換敬拜|進入敬拜|worship\s*mode|switch\s*to\s*worship)/i.test(text)) {
    return {
      kind: 'action',
      decision: validateAction({
        type: 'scene_cue',
        cue: 'worship',
        labelEn: 'Worship mode (Band ON, Pastor MUTED)',
        labelZh: '敬拜模式（開敬拜團、靜音牧師）',
      }),
    };
  }

  // 6b. Lighting scene commands (QLC+)
  const matchedLight = findLightSceneByText(text, lightScenes);
  if (matchedLight) {
    return {
      kind: 'action',
      decision: validateAction({
        type: 'light_scene',
        sceneKey: matchedLight.key,
        labelEn: matchedLight.labelEn,
        labelZh: matchedLight.labelZh,
      }),
    };
  }

  // 7. Channel-specific commands (Mute / Unmute / Louder / Quieter)
  const target = findTargetByText(text, channelMap);

  const isUnmute =
    /\b(unmute|open|turn\s*on)\b|取消靜音|解除靜音|打開|開啟|開一下/i.test(text);
  const isMute =
    !isUnmute &&
    (/\b(mute|shut|turn\s*off|close)\b|靜音|關掉|關閉|關一下/i.test(text));

  const isUp =
    /\b(up|louder|boost|raise|bump|increase|more)\b|大聲|推大|拉大|加一點|多一點|高一點|太小/i.test(
      text,
    );
  const isDown =
    !isUp &&
    (/\b(down|quieter|lower|reduce|softer|less|drop|cut)\b|小聲|拉小|推小|降一點|減一點|低一點|太大/i.test(
      text,
    ));

  if (target && (isMute || isUnmute)) {
    const action: ApprovedAction = {
      type: 'mute',
      ids: target.ids,
      muted: isMute,
      labelEn: `${isMute ? 'Mute' : 'Unmute'} ${target.labelEn}`,
      labelZh: `${isMute ? '靜音' : '取消靜音'}：${target.labelZh}`,
    };
    return { kind: 'action', decision: validateAction(action) };
  }

  if (target && (isUp || isDown)) {
    const numMatch =
      text.match(/(\d+(?:\.\d+)?)\s*(?:db|分貝)/i) ||
      text.match(/(?:加|減|升|降|調)\s*(\d+(?:\.\d+)?)/);
    let magnitude = 2;
    if (numMatch) {
      magnitude = Number(numMatch[1]);
    } else if (/一點點|微微|slightly|a\s*touch|a\s*bit/i.test(text)) {
      magnitude = 1;
    }

    const deltaDb = isUp ? magnitude : -magnitude;
    const action: ApprovedAction = {
      type: 'nudge_fader',
      ids: target.ids,
      deltaDb,
      labelEn: `${target.labelEn} ${deltaDb > 0 ? '+' : ''}${deltaDb} dB`,
      labelZh: `${target.labelZh} ${deltaDb > 0 ? '+' : ''}${deltaDb} dB`,
    };
    return { kind: 'action', decision: validateAction(action) };
  }

  return {
    kind: 'unknown',
    replyEn: `I didn't match a mixer command for "${text}". You can give a command (like "unmute pastor", "keys quieter") or ask a question (like "which channels are live?").`,
    replyZh: `沒對應到控台指令「${text}」。你可以下指令（例如「打開牧師麥克風」、「鋼琴小聲一點」）或直接提問（例如「現在哪幾軌沒靜音？」）。`,
  };
}
