import assert from 'node:assert/strict';
import {
  QU_IDS,
  QuParser,
  address,
  adjustedRaw,
  decodeQu24Meters,
  encodeQu24Meters,
  faderBytes,
  meterRequest,
  muteBytes,
  rawDb,
} from '../src/qu/qu-protocol.ts';
import { QuSimulatorTransport } from '../src/qu/qu-simulator.ts';
import { QuSession } from '../src/qu/qu-session.ts';

// 1. Byte-level Qu-24 protocol vectors (ported from Qu-24_Simple_Sound)
assert.equal(address('ch1'), 0x20);
assert.equal(address('ch24'), 0x37);
assert.equal(address('st3'), 0x42);
assert.equal(address('fx4'), 0x0b);
assert.throws(() => address('ch25'));

assert.deepEqual(muteBytes('ch1', true, 3), [0x93, 0x20, 127, 0x93, 0x20, 0]);
assert.deepEqual(muteBytes('st3', false, 0), [0x90, 0x42, 63, 0x90, 0x42, 0]);
assert.deepEqual(
  faderBytes('ch24', 98, 15),
  [191, 99, 55, 191, 98, 23, 191, 6, 98, 191, 38, 7],
);

assert.equal(rawDb(98), 0);
assert.equal(rawDb(63), -10);
assert.equal(rawDb(0), null);
assert.throws(() => adjustedRaw(0, 1));
assert.throws(() => adjustedRaw(114, 1));
assert.throws(() => adjustedRaw(63, 3)); // > 2 dB rejected

// 2. Fragmented MIDI + real-time byte interleaving + running status
const identity = [240, 0, 0, 26, 80, 17, 1, 0, 3, 17, 2, 1, 97, 247];
const syncEnd = [240, 0, 0, 26, 80, 17, 1, 0, 3, 20, 247];
const events = [];
const parser = new QuParser((e) => events.push(e));
for (const byte of [
  ...identity,
  ...faderBytes('ch1', 63, 3),
  ...muteBytes('ch1', true, 3),
  ...syncEnd,
]) {
  parser.feed([byte, 254]); // 0xFE Active Sensing interleaved
}
assert.equal(events.filter((e) => e.type === 'identity').length, 1);
assert.equal(events.find((e) => e.type === 'fader').raw, 63);
assert.equal(events.filter((e) => e.type === 'mute').length, 1);
assert.equal(events.at(-1).type, 'sync-end');

// 3. Meter frame encode/decode
assert.deepEqual(
  meterRequest(true, 3),
  [240, 0, 0, 26, 80, 17, 1, 0, 3, 18, 1, 247],
);
const frame = encodeQu24Meters({ ch1: -3.5, ch24: -17.25, st3: -22.5 }, -6, 3);
const decoded = decodeQu24Meters(frame.slice(10, -1));
assert.ok(decoded);
assert.equal(decoded.inputs.ch1, -3.5);
assert.equal(decoded.inputs.ch24, -17.25);
assert.equal(decoded.inputs.st3, -22.5);
assert.equal(decoded.peak, -6);
assert.equal(decodeQu24Meters([0, 0]), null);

// 4. QuSession sync gating, readback confirmation, and Undo safety
const sim = new QuSimulatorTransport();
const session = new QuSession(sim);
await session.connect('simulator');
assert.equal(session.state.phase, 'readonly');
assert.equal(session.complete(), true);
assert.equal(sim.sent.length, 1, 'Connect must only request state, never write');

session.enableLive();
assert.equal(session.state.phase, 'live');
assert.equal(sim.board.ch1.muted, true);

await session.setMute(['ch1'], false, 'Unmute pastor');
assert.equal(sim.board.ch1.muted, false);

await session.undo();
assert.equal(sim.board.ch1.muted, true);

// Physical desk change blocks stale Undo
await session.setMute(['ch1'], false, 'Unmute pastor');
sim.simulateDeskChange('ch1', { muted: true });
await assert.rejects(() => session.undo(), /desk changed/i);

// Missing readback locks live control back to readonly
sim.echo = false;
await assert.rejects(
  () => session.setMute(['ch2'], true, 'Mute lead vocal'),
  /No muted readback/i,
);
assert.equal(session.state.phase, 'readonly');
await session.disconnect();

// Incomplete sync blocks enableLive
const incomplete = new QuSimulatorTransport();
incomplete.missingFx4 = true;
const s2 = new QuSession(incomplete);
await s2.connect('simulator');
assert.equal(s2.complete(), false);
assert.throws(() => s2.enableLive());
await s2.disconnect();

// Wrong mixer model rejected
const wrong = new QuSimulatorTransport();
wrong.model = 1;
const s3 = new QuSession(wrong);
await s3.connect('simulator');
assert.equal(s3.state.phase, 'error');
assert.throws(() => s3.enableLive());
await s3.disconnect();

assert.equal(QU_IDS.length, 31);
console.log('PASS: qu-protocol & QuSession byte-level tests');
