# Church Media Assistant — notes for Claude

A Mac-based assistant that runs a Sunday worship service from a cue sheet while a human supervises. It drives PowerPoint lyric slides, the Allen & Heath Qu-24 mixer, OBS and QLC+ lighting.

**Read `docs/SERVICE_AUTOPILOT_PLAN.md` before any work.** It's the agreed design and build order. Work on one build-order step at a time; don't jump ahead.

## Hardware (all Intel Macs)
- **Mac mini (Intel):** the brain. Runs OBS (streaming) and QLC+ (lighting). Must never slow down OBS.
- **MacBook (Intel):** Microsoft PowerPoint for Mac. One deck per service, sermon slides included. The pastor uses a clicker during the sermon.
- **Qu-24:** MIDI over TCP, port 51325, firmware 1.97. Only one TCP MIDI control client at a time.
- **Supervisor:** a phone/iPad web page (Go / Hold / Back / section pad) served from the Mac mini.

## Safety rules (non-negotiable)
- The live cue runner is deterministic code. An LLM never sends commands to a device directly; every proposal goes through a whitelist and safety check.
- The system must work with no internet. Cloud and LLM features are optional extras.
- Never send gain, phantom power, EQ, routing, scene recall, output-master or "mute all" commands automatically. Those are human-only.
- Every mixer write needs readback confirmation; a socket write is not proof. On mismatch or disconnect, stop and report; never replay automatically.
- During the sermon range, send **no** slide commands. The pastor's clicker owns the slides.
- The MacBook helper must never take window focus, or the pastor's clicker stops working.
- When unsure, do nothing. A missed flip is better than a wrong one, and a manual action always wins.
- New detection features run in **shadow mode** (log only, no control) for 1–2 services before they get control.

## Code to reuse
The previous Android project, `oscarkflin/Qu-24_Simple_Sound`, has tested TypeScript for the Qu-24 in `sound-ui/lib/`:
- `qu-protocol.ts`: messages, fader scale, meters;
- `qu-session.ts`: connect, state sync, readback, Undo;
- `auto-balance.ts`: meter handling.

Port that code rather than rewriting it, and keep its byte-level tests.

## Testing reality
Cloud sessions can't reach the booth. Anything touching the Qu-24, PowerPoint, OBS or QLC+ must have:
- a simulator/mock for automated tests;
- a short manual test procedure for the real hardware at church;
- a diagnostic log that can be brought back for analysis.

### First-thing check when running Gemini / Antigravity on the MacBook at church
Before touching live controls, run the read-only hardware check script first (zero mixer writes):
```bash
npm run check:hardware -- --qu <QU24_IP> --qlc <QLC_HOST>
```
This verifies:
1. **Qu-24 USB-B audio** is detected by macOS (`system_profiler SPAudioDataType`) with input/output channels visible;
2. **Qu-24 TCP MIDI (port 51325)** responds with valid firmware and completes a full 31/31 channel read-only sync;
3. **QLC+ WebSocket (port 9999)** is reachable and lists its configured Functions.
Results are saved to `logs/reports/hardware-check-*.json` for GitHub push-back. See `docs/CHURCH_TEST_GUIDE.md`.

## Language
The team is bilingual (English / Traditional Chinese). Lyrics may be Chinese, English or mixed. Operator-facing UI text should support both.
