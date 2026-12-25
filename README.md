# Church Media Assistant (音控執事)

A Mac-based assistant that helps run a Sunday worship service while a human supervises. It is designed to drive:
- the **Allen & Heath Qu-24** mixer (MIDI over TCP, port `51325`);
- PowerPoint lyric slides, following the singing;
- OBS scenes;
- QLC+ lighting.

The supervisor watches and uses **Go / Hold / Back**, voice talkback + question hub (**「音控執事」**), and background balance suggestions from a browser on the Mac mini or a phone/iPad on church Wi-Fi.

- Setup & full usage reference (MacBook / Gemini CLI): [docs/SETUP.md](docs/SETUP.md)
- Church test checklist & log push-back guide: [docs/CHURCH_TEST_GUIDE.md](docs/CHURCH_TEST_GUIDE.md)
- Design and build order: [docs/SERVICE_AUTOPILOT_PLAN.md](docs/SERVICE_AUTOPILOT_PLAN.md)
- Safety rules & notes: [CLAUDE.md](CLAUDE.md)

**Status:** Qu-24 protocol ported + **「音控執事」** local web app (byte-level Qu-24 simulator, real Qu-24 TCP `51325`, editable Channel Patch & Alias Editor, unified Voice Talkback + Question Hub, safety guard, and background balance monitor).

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

*(Optional)* To enable online Claude Haiku Q&A inside the Question Hub when internet is available (strictly read-only advisory; mixer commands always stay deterministic & offline):

```bash
ANTHROPIC_API_KEY=sk-ant-... npm start
```

---

## Channel Patch & Alias Editor (頻道設定)

Click **⚙️ 頻道設定 (Channels)** in the top bar to assign your church's Qu-24 channels:
- Set **Chinese name**, **English name**, **Qu-24 channel(s)** (`1` or `ch1`, or stereo pairs like `9, 10`), **group** (`speech` / `vocals` / `instruments`), and **voice aliases** (e.g. `林牧師, 牧師, 講台`).
- Saved locally to `data/channel-map.json` (git-ignored so `git pull` never overwrites your church's patch) and immediately applied to the channel strips, voice commands, and background balance monitor.

---

## Testing at Church (MacBook + Qu-24 Network & USB-B)

> **Important:** The Qu-24 allows **only one TCP MIDI control client at a time** (port `51325`). Close Qu-Pad / Qu-You or disconnect other MIDI clients before connecting.

### A. Wiring (Target Setup)
1. **Control (MIDI + Meters):** Connect the MacBook to the Qu-24 network (Wi-Fi or Ethernet) so it can reach the Qu-24 IP on TCP port `51325`.
   - *(Tip: to keep internet for Chrome voice recognition / OBS at the same time, use church Wi-Fi + a USB-to-Ethernet adapter to the Qu-24, or vice versa, with the Qu-24 interface's Router/Gateway field left blank.)*
2. **Audio (Booth/Room Mic → MacBook via Qu-24 USB-B):**
   - Plug the booth/room XLR mic into a spare Qu-24 input (e.g. `CH24`).
   - On the Qu-24, **unassign that channel from Main LR and Livestream (Mix 9–10)** so voice commands never leak to the sanctuary or stream.
   - Connect a **USB-B cable** from the Qu-24 to the MacBook (class-compliant on macOS, no driver needed).
   - On the Qu-24, go to **Setup → I/O Patch → USB Audio** and route that booth mic channel to **USB 1 (and/or 2)** (browsers listen to channels 1–2 of the macOS input device).
   - On macOS, open **System Settings → Sound → Input** and select **Qu-24**.

### B. Step-by-Step Verification
1. Start the server on the MacBook (`npm start`) and open **http://127.0.0.1:3456**.
2. Open **⚙️ 頻道設定** and tap the Qu-24 channel buttons to match your church's patch.
3. Open the **「切換至實體 Qu-24 控台連線 (TCP 51325)」** drawer, enter the Qu-24 IPv4 address (e.g. `192.168.1.24`), and click **連線 Qu-24**.
4. **Verify read-only sync first:** confirm the status bar shows `Qu-24 synced (31/31 channels)` and that live channel mutes/faders match the physical desk. No writes are sent on connect.
5. **Supervised mute test (Step 1 gate):**
   - Pick an unused/safe input channel (or test outside of service).
   - Click **啟用實體控制 (Enable Live Control)**.
   - Toggle mute once from the UI or say **「音控執事，打開牧師麥克風」** and confirm the physical Qu-24 mute LED changes **and** the UI logs readback confirmation.
   - Click **還原 (Undo)** (or say **「音控執事，還原」**) and confirm the channel returns to its previous state.
6. **Verify safety blocks:** try saying or typing **「音控執事，把牧師的 Gain 調高」** or **「全部靜音」** — confirm it is blocked and never touches the desk.
7. **Save & push diagnostic report back to GitHub:**
   - Click **📥 儲存測試報告 (Save Report)** in the UI (saves a scrubbed report to `logs/reports/report-*.json`).
   - Once back online, push it back for analysis:
     ```bash
     git add logs/reports/
     git commit -m "Add church Qu-24 test report"
     git push origin main
     ```
   - See [docs/CHURCH_TEST_GUIDE.md](docs/CHURCH_TEST_GUIDE.md) for the full step-by-step checklist.

---

## 「音控執事」 Voice Commands & Question Hub

Use **開啟「音控執事」常駐監聽** (wake-word), **PTT**, or type directly in the unified chat hub:
- **Commands:**
  - `音控執事，打開牧師麥克風` / `Hey Deacon unmute pastor`
  - `音控執事，牧師大聲一點` / `pastor louder` (+2 dB)
  - `音控執事，鋼琴小聲一點` / `keys quieter` (-2 dB)
  - `音控執事，切換講道模式` / `switch to sermon mode`
  - `音控執事，暫停` (Hold) / `音控執事，還原` (Undo)
- **Questions (works 100% offline, optional Claude Haiku when online):**
  - `現在哪幾軌沒靜音？` / `which channels are live?`
  - `目前有什麼異常？` / `any alerts?`
  - `直播聲音太小怎麼辦？` / `有回授怎麼辦？` / `為什麼不能調 Gain？`
- **Blocked by safety guard (desk-only):** preamp gain, +48V phantom power, EQ/dynamics, routing/patching, scene recall, Main LR master, and Mute All.
