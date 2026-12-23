import fs from 'node:fs/promises';
import path from 'node:path';
import { QU_IDS } from '../qu/qu-protocol.ts';

export type ChannelGroup = 'speech' | 'vocals' | 'instruments';

export type ChannelTarget = {
  key: string;
  labelEn: string;
  labelZh: string;
  ids: string[];
  group: ChannelGroup;
  aliases: string[];
};

/**
 * Default church patch layout matching Qu-24_Simple_Sound's initialProfile.
 * Persisted to data/channel-map.json when edited in the UI.
 */
export const DEFAULT_CHANNEL_MAP: ChannelTarget[] = [
  {
    key: 'pastor',
    labelEn: 'Pastor Mic',
    labelZh: '牧師麥克風',
    ids: ['ch1'],
    group: 'speech',
    aliases: [
      '牧師',
      '牧師麥',
      '牧師麥克風',
      '講台',
      '講員',
      '主講',
      'pastor',
      'preacher',
      'pulpit',
      'speech',
      'ch1',
      'channel 1',
      '1號',
      '第一軌',
    ],
  },
  {
    key: 'lead_vocal',
    labelEn: 'Lead Vocal',
    labelZh: '主領人聲',
    ids: ['ch2'],
    group: 'vocals',
    aliases: [
      '主領',
      '領唱',
      '敬拜主領',
      '主唱',
      'lead vocal',
      'lead',
      'worship leader',
      'ch2',
      'channel 2',
      '2號',
      '第二軌',
    ],
  },
  {
    key: 'bgv',
    labelEn: 'Backing Vocals',
    labelZh: '合聲人聲',
    ids: ['ch3', 'ch4'],
    group: 'vocals',
    aliases: [
      '合聲',
      '配唱',
      '和聲',
      'backing vocals',
      'bgv',
      'vocals',
      'singers',
      'ch3',
      'ch4',
    ],
  },
  {
    key: 'keys',
    labelEn: 'Keys / Piano',
    labelZh: '鋼琴 / 鍵盤',
    ids: ['ch9', 'ch10'],
    group: 'instruments',
    aliases: [
      '鋼琴',
      '鍵盤',
      '司琴',
      '琴',
      'keys',
      'keyboard',
      'piano',
      'ch9',
      'ch10',
    ],
  },
  {
    key: 'acoustic',
    labelEn: 'Acoustic Guitar',
    labelZh: '木吉他',
    ids: ['ch11'],
    group: 'instruments',
    aliases: [
      '吉他',
      '木吉他',
      '結他',
      'guitar',
      'acoustic',
      'ch11',
      'channel 11',
    ],
  },
  {
    key: 'drums',
    labelEn: 'Drums',
    labelZh: '爵士鼓',
    ids: ['ch13', 'ch14'],
    group: 'instruments',
    aliases: ['鼓', '爵士鼓', '打鼓', 'drums', 'drum', 'ch13', 'ch14'],
  },
];

export function parseChannelIdList(input: string | string[]): string[] {
  const rawList = Array.isArray(input)
    ? input
    : String(input)
        .split(/[,，\s]+/)
        .filter(Boolean);

  return rawList.map((token) => {
    const t = token.trim().toLowerCase();
    if (/^\d{1,2}$/.test(t)) return `ch${Number(t)}`;
    return t;
  });
}

export function validateChannelMap(input: unknown): ChannelTarget[] {
  if (!Array.isArray(input) || input.length === 0) {
    throw new Error('At least one channel source is required.');
  }
  const usedIds = new Set<string>();
  const usedKeys = new Set<string>();

  return input.map((raw, idx) => {
    const item = raw as Partial<ChannelTarget> & { ids?: string | string[]; aliases?: string | string[] };
    const labelZh = String(item.labelZh || '').trim();
    const labelEn = String(item.labelEn || '').trim();
    if (!labelZh && !labelEn) {
      throw new Error(`Row ${idx + 1}: enter at least a Chinese or English name.`);
    }

    const group: ChannelGroup =
      item.group === 'speech' || item.group === 'vocals' || item.group === 'instruments'
        ? item.group
        : 'instruments';

    const ids = parseChannelIdList(item.ids ?? []);
    if (!ids.length) {
      throw new Error(`"${labelZh || labelEn}": enter at least one Qu-24 channel (e.g. ch1 or 9, 10).`);
    }
    for (const id of ids) {
      if (!QU_IDS.includes(id)) {
        throw new Error(`"${labelZh || labelEn}": unsupported Qu-24 channel "${id}". Use ch1–ch24, st1–st3, or fx1–fx4.`);
      }
      if (usedIds.has(id)) {
        throw new Error(`Channel ${id.toUpperCase()} is assigned more than once. Each Qu-24 input can belong to only one source.`);
      }
      usedIds.add(id);
    }

    const baseKey =
      String(item.key || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]+/g, '_') || `src_${idx + 1}`;
    let key = baseKey;
    let suffix = 2;
    while (usedKeys.has(key)) {
      key = `${baseKey}_${suffix++}`;
    }
    usedKeys.add(key);

    const aliasList = Array.isArray(item.aliases)
      ? item.aliases
      : String(item.aliases || '')
          .split(/[,，、\n]+/)
          .filter(Boolean);
    const aliases = [
      ...new Set(
        [
          ...aliasList.map((a) => String(a).trim()).filter(Boolean),
          ...(labelZh ? [labelZh] : []),
          ...(labelEn ? [labelEn] : []),
          ...ids,
        ].filter(Boolean),
      ),
    ];

    return {
      key,
      labelZh: labelZh || labelEn,
      labelEn: labelEn || labelZh,
      ids,
      group,
      aliases,
    };
  });
}

export async function loadChannelMap(filePath: string): Promise<ChannelTarget[]> {
  try {
    const text = await fs.readFile(filePath, 'utf8');
    return validateChannelMap(JSON.parse(text));
  } catch {
    return structuredClone(DEFAULT_CHANNEL_MAP);
  }
}

export async function saveChannelMap(
  filePath: string,
  channels: ChannelTarget[],
): Promise<ChannelTarget[]> {
  const validated = validateChannelMap(channels);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(validated, null, 2) + '\n', 'utf8');
  return validated;
}

export function buildGroupTargets(channelMap: ChannelTarget[]) {
  const instrumentIds = channelMap
    .filter((c) => c.group === 'instruments')
    .flatMap((c) => c.ids);
  const worshipIds = channelMap
    .filter((c) => c.group === 'vocals' || c.group === 'instruments')
    .flatMap((c) => c.ids);

  return {
    band: {
      key: 'band',
      labelEn: 'Worship Band',
      labelZh: '敬拜團 / 樂器',
      ids: instrumentIds,
      aliases: ['樂團', '樂器', '敬拜團樂器', 'band', 'instruments', 'music'],
    },
    worship: {
      key: 'worship',
      labelEn: 'All Worship (Vocals + Band)',
      labelZh: '整個敬拜團',
      ids: worshipIds,
      aliases: ['敬拜', '敬拜團', '所有樂手', 'worship', 'worship team'],
    },
  };
}

export function findTargetByText(
  text: string,
  channelMap: ChannelTarget[] = DEFAULT_CHANNEL_MAP,
): { key: string; labelEn: string; labelZh: string; ids: string[] } | null {
  const lower = text.toLowerCase();

  // Check explicit channel number first (e.g. "ch12", "channel 12", "第12軌", "12號")
  const explicit =
    lower.match(/\bch(?:annel)?\s*(\d{1,2})\b/) ||
    lower.match(/第?\s*(\d{1,2})\s*(?:軌|號|頻道)/);
  if (explicit) {
    const num = Number(explicit[1]);
    if (num >= 1 && num <= 24) {
      const mapped = channelMap.find((c) => c.ids.includes(`ch${num}`));
      if (mapped && mapped.ids.length === 1) return mapped;
      return {
        key: `ch${num}`,
        labelEn: `Channel ${num}`,
        labelZh: `第 ${num} 軌`,
        ids: [`ch${num}`],
      };
    }
  }

  // Match longest alias first so specific names win over generic ones
  const candidates: {
    alias: string;
    target: { key: string; labelEn: string; labelZh: string; ids: string[] };
  }[] = [];

  for (const ch of channelMap) {
    for (const alias of ch.aliases) {
      candidates.push({ alias: alias.toLowerCase(), target: ch });
    }
  }
  const groups = buildGroupTargets(channelMap);
  for (const grp of Object.values(groups)) {
    if (!grp.ids.length) continue;
    for (const alias of grp.aliases) {
      candidates.push({ alias: alias.toLowerCase(), target: grp });
    }
  }

  candidates.sort((a, b) => b.alias.length - a.alias.length);
  for (const c of candidates) {
    if (lower.includes(c.alias)) return c.target;
  }
  return null;
}
