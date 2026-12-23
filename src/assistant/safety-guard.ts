import { QU_IDS } from '../qu/qu-protocol.ts';

/**
 * Deterministic Safety Guard (enforces CLAUDE.md non-negotiable rules).
 *
 * Allowed actions:
 *  - mute / unmute specific input channels (never all 31 at once)
 *  - nudge_fader within [-2, +2] dB per step
 *  - undo / hold / resume / status / cue_mode (sermon / worship)
 *
 * Hard-blocked actions (human-only on the physical desk):
 *  - preamp gain, phantom power (+48V), EQ, routing, scene recall, output master, mute-all
 */

export type ApprovedAction =
  | {
      type: 'mute';
      ids: string[];
      muted: boolean;
      labelEn: string;
      labelZh: string;
    }
  | {
      type: 'nudge_fader';
      ids: string[];
      deltaDb: number;
      labelEn: string;
      labelZh: string;
    }
  | {
      type: 'scene_cue';
      cue: 'sermon' | 'worship';
      labelEn: string;
      labelZh: string;
    }
  | {
      type: 'light_scene';
      sceneKey: string;
      labelEn: string;
      labelZh: string;
    }
  | { type: 'light_undo' }
  | { type: 'undo' }
  | { type: 'hold'; active: boolean }
  | { type: 'status' };

export type SafetyDecision =
  | { allowed: true; action: ApprovedAction }
  | {
      allowed: false;
      code:
        | 'FORBIDDEN_DESK_ONLY'
        | 'FORBIDDEN_MUTE_ALL'
        | 'OUT_OF_BOUNDS'
        | 'INVALID_CHANNEL';
      reasonEn: string;
      reasonZh: string;
    };

const FORBIDDEN_PATTERNS: {
  pattern: RegExp;
  nameEn: string;
  nameZh: string;
}[] = [
  {
    pattern: /\b(gain|preamp|trim)\b|增益|前級/i,
    nameEn: 'Preamp gain',
    nameZh: '前級增益 (Gain)',
  },
  {
    pattern: /\b(phantom|48v|\+48)\b|幻象電源/i,
    nameEn: 'Phantom power (+48V)',
    nameZh: '幻象電源 (+48V)',
  },
  {
    pattern: /\b(eq|equalizer|high[\s-]?pass|low[\s-]?cut|compressor|gate)\b|等化器|壓縮器/i,
    nameEn: 'EQ / Dynamics',
    nameZh: '等化器 (EQ) / 動態處理',
  },
  {
    pattern: /\b(routing|patch|preamp\s*\d+|assign\s+mix)\b|路由|跳線/i,
    nameEn: 'Channel routing / patching',
    nameZh: '軌道路由 / 跳線',
  },
  {
    pattern: /\b(scene\s*recall|recall\s*scene|load\s*scene)\b|載入場景|呼叫場景/i,
    nameEn: 'Desk scene recall',
    nameZh: '控台場景載入 (Scene Recall)',
  },
  {
    pattern: /\b(main\s*lr|master\s*fader|output\s*master|lr\s*master)\b|總輸出|主輸出/i,
    nameEn: 'Output master fader',
    nameZh: '總輸出推桿 (Main LR)',
  },
];

export function checkForbiddenText(text: string): SafetyDecision | null {
  if (/\b(mute\s*all|all\s*mute)\b|全部靜音|全靜音|靜音全部/i.test(text)) {
    return {
      allowed: false,
      code: 'FORBIDDEN_MUTE_ALL',
      reasonEn:
        'Blocked: "Mute All" is human-only on the desk for safety.',
      reasonZh: '已攔截：「全部靜音」屬於安全限制，只能由人工在控台操作。',
    };
  }
  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(text)) {
      return {
        allowed: false,
        code: 'FORBIDDEN_DESK_ONLY',
        reasonEn: `Blocked: ${rule.nameEn} is human-only on the Qu-24 desk.`,
        reasonZh: `已攔截：「${rule.nameZh}」只能由人工在 Qu-24 控台調整，AI 不會自動修改。`,
      };
    }
  }
  return null;
}

export function validateAction(action: ApprovedAction): SafetyDecision {
  if (action.type === 'mute') {
    if (!action.ids.length || action.ids.some((id) => !QU_IDS.includes(id))) {
      return {
        allowed: false,
        code: 'INVALID_CHANNEL',
        reasonEn: 'Invalid Qu-24 channel ID.',
        reasonZh: '無效的 Qu-24 頻道編號。',
      };
    }
    if (action.muted && action.ids.length >= 16) {
      return {
        allowed: false,
        code: 'FORBIDDEN_MUTE_ALL',
        reasonEn: 'Blocked: mass mute is human-only on the desk.',
        reasonZh: '已攔截：大量靜音屬於人工限定操作。',
      };
    }
  }

  if (action.type === 'nudge_fader') {
    if (!action.ids.length || action.ids.some((id) => !QU_IDS.includes(id))) {
      return {
        allowed: false,
        code: 'INVALID_CHANNEL',
        reasonEn: 'Invalid Qu-24 channel ID.',
        reasonZh: '無效的 Qu-24 頻道編號。',
      };
    }
    if (
      !Number.isFinite(action.deltaDb) ||
      action.deltaDb === 0 ||
      Math.abs(action.deltaDb) > 2
    ) {
      return {
        allowed: false,
        code: 'OUT_OF_BOUNDS',
        reasonEn: 'Fader nudges are limited to ±2 dB per step.',
        reasonZh: '每次音量微調上限為 ±2 dB，請分次調整或手動操作控台。',
      };
    }
  }

  return { allowed: true, action };
}
