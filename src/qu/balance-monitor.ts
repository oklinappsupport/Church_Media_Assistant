import { DEFAULT_CHANNEL_MAP, type ChannelTarget } from '../assistant/channel-map.ts';
import type { ApprovedAction } from '../assistant/safety-guard.ts';
import type { ObservedChannel } from './qu-session.ts';

export type MonitorAlert = {
  id: string;
  kind: 'muted_talking' | 'quiet_speech' | 'vocal_buried' | 'clipping';
  severity: 'warn' | 'urgent';
  titleEn: string;
  titleZh: string;
  detailEn: string;
  detailZh: string;
  createdAt: number;
  proposedAction?: ApprovedAction;
};

type Sample = {
  at: number;
  inputs: Record<string, number>;
  peak: number;
};

/**
 * Always-on background sound balance & safety monitor.
 * Runs deterministically on Qu-24 MIDI meters (no LLM in the hot loop).
 * Starts in advisory mode: surfaces one-tap / voice-confirmable alerts.
 */
export class BackgroundBalanceMonitor {
  private samples: Sample[] = [];
  private activeAlerts = new Map<string, MonitorAlert>();
  private mutedSpeechStreak = new Map<string, number>();
  private quietSpeechStreak = 0;
  private vocalBuriedStreak = 0;
  private channelMap: ChannelTarget[];
  enabled = true;

  constructor(channelMap: ChannelTarget[] = DEFAULT_CHANNEL_MAP) {
    this.channelMap = channelMap;
  }

  setChannelMap(channelMap: ChannelTarget[]) {
    this.channelMap = channelMap;
    this.reset();
  }

  reset() {
    this.samples = [];
    this.activeAlerts.clear();
    this.mutedSpeechStreak.clear();
    this.quietSpeechStreak = 0;
    this.vocalBuriedStreak = 0;
  }

  dismiss(alertId: string) {
    this.activeAlerts.delete(alertId);
  }

  getAlerts(): MonitorAlert[] {
    return [...this.activeAlerts.values()].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
  }

  ingest(
    frame: { inputs: Record<string, number>; peak: number; at: number },
    observed: Record<string, ObservedChannel>,
  ): MonitorAlert[] {
    if (!this.enabled) return [];

    this.samples.push(frame);
    this.samples = this.samples.filter((s) => s.at >= frame.at - 10000);
    const newlyRaised: MonitorAlert[] = [];

    const raise = (alert: MonitorAlert) => {
      if (!this.activeAlerts.has(alert.id)) {
        newlyRaised.push(alert);
      }
      this.activeAlerts.set(alert.id, alert);
    };

    // 1. Clipping / near-clipping warning (human-only preamp gain check)
    if (frame.peak >= -3) {
      raise({
        id: 'clipping',
        kind: 'clipping',
        severity: 'urgent',
        titleEn: 'Signal near clipping!',
        titleZh: '訊號接近破音 (Clipping)！',
        detailEn: `Peak reached ${frame.peak.toFixed(1)} dB. Lower preamp gain on the Qu-24 desk.`,
        detailZh: `峰值達到 ${frame.peak.toFixed(1)} dB，請直接在 Qu-24 控台調降前級增益 (Gain)。`,
        createdAt: frame.at,
      });
    } else {
      this.activeAlerts.delete('clipping');
    }

    // 2. Talking into a muted mic (pre-fader meter hot while channel is muted)
    for (const target of this.channelMap) {
      if (target.group !== 'speech' && target.key !== 'lead_vocal') continue;
      const chId = target.ids[0];
      const level = frame.inputs[chId] ?? -60;
      const isMuted = observed[chId]?.muted === true;
      const alertKey = `muted_talking:${chId}`;

      if (isMuted && level > -26) {
        const count = (this.mutedSpeechStreak.get(chId) ?? 0) + 1;
        this.mutedSpeechStreak.set(chId, count);
        if (count >= 4) {
          raise({
            id: alertKey,
            kind: 'muted_talking',
            severity: 'urgent',
            titleEn: `${target.labelEn} is muted while active!`,
            titleZh: `${target.labelZh}目前靜音，但偵測到講話訊號！`,
            detailEn: `Pre-fader meter is ${level.toFixed(0)} dB on ${chId.toUpperCase()}.`,
            detailZh: `${chId.toUpperCase()} 訊號強度 ${level.toFixed(0)} dB，是否立即取消靜音？`,
            createdAt: frame.at,
            proposedAction: {
              type: 'mute',
              ids: target.ids,
              muted: false,
              labelEn: `Unmute ${target.labelEn}`,
              labelZh: `取消靜音：${target.labelZh}`,
            },
          });
        }
      } else {
        this.mutedSpeechStreak.set(chId, 0);
        this.activeAlerts.delete(alertKey);
      }
    }

    // 3. Pastor mic active & unmuted, but consistently too quiet (-42 to -30 dB)
    const pastor = this.channelMap.find((c) => c.key === 'pastor');
    if (pastor) {
      const chId = pastor.ids[0];
      const level = frame.inputs[chId] ?? -60;
      const isLive = observed[chId]?.muted === false;
      if (isLive && level > -44 && level < -30) {
        this.quietSpeechStreak++;
        if (this.quietSpeechStreak >= 6) {
          raise({
            id: 'quiet_speech:ch1',
            kind: 'quiet_speech',
            severity: 'warn',
            titleEn: 'Pastor mic is sounding quiet',
            titleZh: '牧師麥克風音量偏小',
            detailEn: `Average signal around ${level.toFixed(0)} dB. Suggest +2 dB nudge.`,
            detailZh: `目前訊號約 ${level.toFixed(0)} dB，建議微調推大 +2 dB。`,
            createdAt: frame.at,
            proposedAction: {
              type: 'nudge_fader',
              ids: pastor.ids,
              deltaDb: 2,
              labelEn: 'Boost Pastor Mic +2 dB',
              labelZh: '牧師麥克風 +2 dB',
            },
          });
        }
      } else {
        this.quietSpeechStreak = 0;
        this.activeAlerts.delete('quiet_speech:ch1');
      }
    }

    // 4. Worship lead vocal buried under band instruments
    const lead = this.channelMap.find((c) => c.key === 'lead_vocal');
    if (lead) {
      const leadId = lead.ids[0];
      const leadLive = observed[leadId]?.muted === false;
      const leadLvl = frame.inputs[leadId] ?? -60;
      const bandIds = ['ch9', 'ch10', 'ch11', 'ch13', 'ch14'].filter(
        (id) => observed[id]?.muted === false,
      );
      if (leadLive && bandIds.length > 0) {
        const bandMax = Math.max(...bandIds.map((id) => frame.inputs[id] ?? -60));
        if (leadLvl > -42 && bandMax - leadLvl >= 12) {
          this.vocalBuriedStreak++;
          if (this.vocalBuriedStreak >= 6) {
            raise({
              id: 'vocal_buried:ch2',
              kind: 'vocal_buried',
              severity: 'warn',
              titleEn: 'Lead vocal is buried under the band',
              titleZh: '主領人聲被樂團蓋過',
              detailEn: `Lead vocal (${leadLvl.toFixed(0)} dB) is ${(bandMax - leadLvl).toFixed(0)} dB below instruments.`,
              detailZh: `主領人聲 (${leadLvl.toFixed(0)} dB) 比樂器低 ${(bandMax - leadLvl).toFixed(0)} dB，建議推大主領 +2 dB。`,
              createdAt: frame.at,
              proposedAction: {
                type: 'nudge_fader',
                ids: lead.ids,
                deltaDb: 2,
                labelEn: 'Boost Lead Vocal +2 dB',
                labelZh: '主領人聲 +2 dB',
              },
            });
          }
        } else {
          this.vocalBuriedStreak = 0;
          this.activeAlerts.delete('vocal_buried:ch2');
        }
      } else {
        this.vocalBuriedStreak = 0;
        this.activeAlerts.delete('vocal_buried:ch2');
      }
    }

    return newlyRaised;
  }
}
