# Church Media Assistant (音控小哥)

A Mac-based assistant that helps run a Sunday worship service while a human supervises. It is designed to drive:
- the **Allen & Heath Qu-24** mixer (MIDI over TCP, port `51325`);
- PowerPoint lyric slides, following the singing;
- OBS scenes;
- QLC+ lighting.

The supervisor watches and uses **Go / Hold / Back**, voice talkback (**「音控小哥」**), and background balance suggestions from a browser on the Mac mini or a phone/iPad on church Wi-Fi.

- Design and build order: [docs/SERVICE_AUTOPILOT_PLAN.md](docs/SERVICE_AUTOPILOT_PLAN.md)
- Safety rules & notes: [CLAUDE.md](CLAUDE.md)

**Status:** Qu-24 protocol ported + **「音控小哥」** local web prototype (with byte-level Qu-24 simulator, bilingual voice talkback, safety guard, background balance monitor, and real Qu-24 TCP `51325` mode).

This project replaces the earlier Android app ([Qu-24_Simple_Sound](https://github.com/oscarkflin/Qu-24_Simple_Sound)) and reuses its tested Qu-24 protocol and readback-safety logic.

---

## Quick Start (Mac mini or Windows)

Requires **Node.js 22.13+** (zero `npm install` needed).

```bash
git clone https://github.com/oklinappsupport/Church_Media_Assistant.git
cd Church_Media_Assistant
npm test
npm start
```

Open **http://127.0.0.1:3456** in Chrome, Edge, or Safari.
To open the dashboard from a phone/iPad on the same church Wi-Fi, bind to all interfaces:

```bash
HOST=0.0.0.0 PORT=3456 npm start
```

---

## Testing at Church (Real Qu-24 Manual Procedure)

> **Important:** The Qu-24 allows **only one TCP MIDI control client at a time** (port `51325`). Close Qu-Pad / Qu-You or disconnect other MIDI clients before connecting.

1. Start the server on the Mac mini (`npm start`) and open **http://127.0.0.1:3456**.
2. Open the **「切換至實體 Qu-24 控台連線 (TCP 51325)」** drawer.
3. Enter the Qu-24's IPv4 address (e.g. `192.168.1.24`) and click **連線 Qu-24**.
4. **Verify read-only sync first:** confirm the status bar shows `Qu-24 synced (31/31 channels)` and that live channel mutes/faders match the physical desk. No writes are sent on connect.
5. **Supervised mute test (Step 1 gate):**
   - Pick an unused/safe input channel (or do this outside of service).
   - Click **啟用實體控制 (Enable Live Control)**.
   - Toggle mute once from the UI or say **「音控小哥，打開牧師麥克風」** and confirm the physical Qu-24 mute LED changes **and** the UI logs readback confirmation.
   - Click **還原 (Undo)** (or say **「音控小哥，還原」**) and confirm the channel returns to its previous state.
6. **Verify safety blocks:** try saying or typing **「音控小哥，把牧師的 Gain 調高」** or **「全部靜音」** — confirm it is blocked and never touches the desk.

---

## Voice Commands (「音控小哥」)

Click **開啟「音控小哥」常駐監聽** (wake-word mode) or **PTT** (single command), or type in the command box:
- `音控小哥，打開牧師麥克風` / `Hey Sound unmute pastor`
- `音控小哥，牧師大聲一點` / `Hey Sound pastor louder` (+2 dB)
- `音控小哥，鋼琴小聲一點` / `Hey Sound keys quieter` (-2 dB)
- `音控小哥，切換講道模式` / `switch to sermon mode`
- `音控小哥，切換敬拜模式` / `switch to worship mode`
- `音控小哥，暫停` (Hold) / `音控小哥，還原` (Undo)
- **Blocked by safety guard (desk-only):** preamp gain, +48V phantom power, EQ/dynamics, routing/patching, scene recall, Main LR master, and Mute All.
