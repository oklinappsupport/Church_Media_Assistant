# Setup & Usage Reference (`音控執事` — MacBook / Mac mini)

> **For both humans and Gemini CLI / Antigravity:** This is the single-page reference for installing dependencies, configuring `.env`, testing Qu-24 (TCP `51325` + USB-B Audio) & QLC+ (`-w` WebSocket `9999`), understanding what **音控執事** modifies directly vs. coaches by hand, and pushing diagnostic logs back to GitHub.

---

## 1. Install on macOS (One-Time Setup)

### Option A — Homebrew (Recommended)
```bash
brew install node@22 gemini-cli
git clone https://github.com/oklinappsupport/Church_Media_Assistant.git
cd Church_Media_Assistant
```

### Option B — npm (if Node 22.13+ is already installed)
```bash
npm install -g @google/gemini-cli
git clone https://github.com/oklinappsupport/Church_Media_Assistant.git
cd Church_Media_Assistant
```

Verify installation (zero `npm install` needed for this project):
```bash
node -v        # Must be >= 22.13.0
npm test       # Runs byte-level Qu-24 & assistant tests
```

---

## 2. Optional AI Configuration (`.env` — Never Commit to Git)

The app works **100% offline** out of the box (deterministic commands, safety guard, background balance monitor, offline Qu-24 PEQ tone advisor).

To enable live **Gemini 3.5 Flash Lite** coaching + natural-language safe action execution when online, create a local `.env` file in the repo root (`.env` is git-ignored):

```bash
cat > .env << 'EOF'
GEMINI_API_KEY=your_google_ai_studio_or_gemini_api_key
# Optional: override model (default: gemini-3.5-flash-lite)
# GEMINI_MODEL=gemini-3.5-flash-lite
# Optional: local offline Ollama fallback
# OLLAMA_MODEL=qwen2.5:7b
EOF
```

---

## 3. First-Thing Hardware Check at Church (Read-Only, Zero Writes)

> **Close Qu-Pad / Qu-You first!** The Qu-24 allows only **1 TCP MIDI client** on port `51325`.

Before starting the web UI, run:
```bash
git pull origin main
npm run check:hardware -- --qu 192.168.1.24 --qlc 127.0.0.1
```
*(Replace `192.168.1.24` with the Qu-24 IP and `127.0.0.1` with the QLC+ Mac's IP.)*

This checks and logs into `logs/reports/hardware-check-*.json`:
1. **macOS USB-B Audio (`Qu-24`):** confirms macOS CoreAudio detects `Qu-24` and reports channel counts.
2. **Qu-24 TCP MIDI (`51325`):** confirms firmware version (e.g. `1.97`) and full 31/31 channel read-only sync.
3. **QLC+ WebSocket (`9999`):** confirms QLC+ (`-w`) is reachable and lists discovered QLC+ Functions.

### Qu-24 USB-B Audio Routing (for Booth Mic → MacBook)
1. Plug the booth/room XLR mic into a spare Qu-24 input (e.g. `CH24`).
2. Unassign `CH24` from **Main LR** and **Livestream (Mix 9–10)** so voice commands never leak out.
3. Connect **USB-B** (Qu-24 → MacBook, class-compliant, no driver needed).
4. On the Qu-24: **`Setup → I/O Patch → USB Audio`** → route `CH24` to **`USB 1` (and/or `USB 2`)**.
5. On macOS: **System Settings → Sound → Input → `Qu-24`**.

### Dual-Network Tip (Keep Internet + Isolated Qu-24 Network)
If the Qu-24 is on an offline Wi-Fi/router, connect the Mac to **both** networks (e.g. Church Internet on Ethernet + Qu-24 on Wi-Fi, or vice versa). In **System Settings → Network**, put Church Internet first in **Set Service Order**, and leave the **Router / Gateway** field blank on the Qu-24 interface.

---

## 4. Start the Media Hub Server

```bash
# Local Mac only:
npm start

# Also accessible from phone / iPad on church Wi-Fi:
HOST=0.0.0.0 PORT=3456 npm start
```
Open **http://127.0.0.1:3456** in Chrome, Edge, or Safari.

---

## 5. What `音控執事` Modifies Directly vs. Guides by Hand

| Action | Handled Directly on Qu-24 / QLC+? | Safety & Verification |
|---|---|---|
| **Channel Mute / Unmute** (`打開牧師麥克風`, `靜音鋼琴`) | ✅ **Yes — Direct** | Readback-verified on Qu-24 + Undo |
| **Fader Nudges ±1 to ±2 dB** (`牧師大聲一點`, `鋼琴小聲一點`) | ✅ **Yes — Direct** | Bounded ±2 dB/step, readback-verified + Undo |
| **Service Modes** (`切換講道模式`, `切換敬拜模式`) | ✅ **Yes — Direct** | Switches Qu-24 mutes + linked QLC+ lighting |
| **Sunday Default Preset** (`💾 存為主日預設` / `▶️ 載入主日預設`) | ✅ **Yes (Mutes) + Target dB tags** | Saved to `data/sunday-default.json` |
| **QLC+ Lighting Scenes & 10-Fixture DMX** (Dimmer, Color, Pan/Tilt, Zoom, Click-to-Aim) | ✅ **Yes — Direct** | Sent via QLC+ WebSocket (`QLC+API` & `CH\|addr\|val`) |
| **Preamp Gain, +48V Phantom, PEQ/GEQ, Compressor, Routing, Scene Recall, Main LR, Mute All** | ❌ **Human-only on Qu-24 desk** (CLAUDE.md safety rule) | Blocked if requested; **音控執事** gives exact Hz / dB / Q step-by-step instructions to adjust on the Qu-24 screen |

*(When Gemini is enabled, natural-language requests like *"鋼琴好像太大聲了"* both explain what it's doing **and** execute the safe whitelisted adjustment directly with readback confirmation!)*

---

## 6. Saved Local Config Files (Git-Ignored)

All church-specific configs live in `data/` (ignored by git so `git pull` never overwrites them):
- `data/channel-map.json` — Qu-24 channel patch & voice aliases (edited via **⚙️ 頻道與軌道設定**).
- `data/sunday-default.json` — Saved Sunday Default mutes & target dB levels.
- `data/lighting-config.json` — Saved QLC+ IP/Port, scene mappings, and 10-fixture Floor Plan coordinates & DMX offsets.

---

## 7. Push Diagnostic Logs Back to GitHub for Analysis

1. Click **📥 儲存測試報告 (Save Report)** in the web UI (writes a scrubbed JSON report to `logs/reports/report-*.json`).
2. Once online, push reports back:
```bash
git add logs/reports/
git commit -m "Add church Qu-24 test report"
git push origin main
```
