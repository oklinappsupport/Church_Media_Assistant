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
 * Editable later per church sanctuary.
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

export const GROUP_TARGETS: Record<
  string,
  { key: string; labelEn: string; labelZh: string; ids: string[]; aliases: string[] }
> = {
  band: {
    key: 'band',
    labelEn: 'Worship Band',
    labelZh: '敬拜團 / 樂器',
    ids: ['ch9', 'ch10', 'ch11', 'ch13', 'ch14'],
    aliases: ['樂團', '樂器', '敬拜團樂器', 'band', 'instruments', 'music'],
  },
  worship: {
    key: 'worship',
    labelEn: 'All Worship (Vocals + Band)',
    labelZh: '整個敬拜團',
    ids: ['ch2', 'ch3', 'ch4', 'ch9', 'ch10', 'ch11', 'ch13', 'ch14'],
    aliases: ['敬拜', '敬拜團', '所有樂手', 'worship', 'worship team'],
  },
};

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

  // Match longest alias first so "敬拜團樂器" wins over "敬拜"
  const candidates: {
    alias: string;
    target: { key: string; labelEn: string; labelZh: string; ids: string[] };
  }[] = [];

  for (const ch of channelMap) {
    for (const alias of ch.aliases) {
      candidates.push({ alias: alias.toLowerCase(), target: ch });
    }
  }
  for (const grp of Object.values(GROUP_TARGETS)) {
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
