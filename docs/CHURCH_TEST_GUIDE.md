# 教會現場測試與回傳 Log 指南 / Church Test & Log Push-Back Guide

這份清單給你帶 **MacBook**（含 Antigravity / Gemini）去教會測試 **「音控執事」 + Qu-24 + QLC+** 時照著做。

---

## Step 0：到教會第一件事 — 跑唯讀硬體連線檢查（給 Gemini / 自己優先執行）

> **重要提醒：** Qu-24 同時只允許 **1 個 TCP MIDI 控制端**（Port `51325`）。連線前請先關掉其他 iPad 上的 **Qu-Pad / Qu-You**。

接好 **Qu-24 網路（Wi-Fi 或 Ethernet）** 與 **Qu-24 USB-B 線到 MacBook** 後，第一件事先跑這個 **100% 唯讀（零寫入）** 的檢查指令：

```bash
git pull origin main
npm run check:hardware -- --qu 192.168.1.24 --qlc 127.0.0.1
```
*(把 `192.168.1.24` 換成教會 Qu-24 實際 IP；若 QLC+ 在另一台 Mac mini，把 `--qlc` 換成 Mac mini 的 IP。)*

它會自動檢查三件事並把結果存成 `logs/reports/hardware-check-*.json`：
1. **macOS USB-B 音訊檢查：** 確認 MacBook 是否正確讀到 **`Qu-24` USB Audio**（以及輸入/輸出軌道數、是否已設為預設輸入）。
2. **Qu-24 TCP MIDI (51325) 檢查：** 確認韌體版本（如 `1.97`）與全部 31 軌靜音/推桿唯讀同步是否正常。
3. **QLC+ WebSocket (9999) 檢查：** 若 QLC+ 已加 `-w` 啟動，自動抓出目前所有 QLC+ Function 清單。

---

## Step 1：確認 Qu-24 USB-B 音訊路由（給「音控執事」收音）

1. 把音控台麥克風（XLR）插進 Qu-24 空軌（例 `CH24`），並在控台關掉這軌的 **Main LR** 與 **直播 Mix 9–10**。
2. 在 Qu-24 進入 **`Setup → I/O Patch → USB Audio`**，把該軌指派到 **`USB 1`（或 `USB 1 & 2`）**。
3. 在 MacBook **系統設定 → 聲音 → 輸入** 選擇 **`Qu-24`**。

---

## Step 2：啟動網站、存「主日預設」、驗證控台與燈光

```bash
npm start
```
打開 **http://127.0.0.1:3456**：

### 音控（Tab 1：🎙️ 音控與總控）
- [ ] **⚙️ 頻道與軌道設定：** 點選教會實際的 Qu-24 軌道並儲存（存於 `data/channel-map.json`）。
- [ ] **唯讀連線：** 展開「切換至實體 Qu-24 控台連線」→ 輸入 IP → 點 **連線 Qu-24** → 確認顯示 `31/31` 同步。
- [ ] **💾 存為主日預設（Sunday Default）：** 在實體控台把主日標準音量與靜音調好後，按 **💾 存為主日預設**（存在 `data/sunday-default.json`）。之後每個主日開場只要按 **▶️ 載入主日預設** 即可快速套用靜音並顯示各軌目標 dB！
- [ ] **單軌靜音 + Undo 測試：** 點 **啟用實體控制** → 測一軌靜音並確認實體 MUTE 燈變化 → 按 **還原 (Undo)** 確認退回。
- [ ] **安全攔截測試：** 輸入「把牧師的 Gain 調高」與「全部靜音」確認被擋下。

### 燈光（Tab 2：💡 舞台燈光平面圖 — 2× COLORado · 4× Washer · 4× Moving Head）
- [ ] **設定 QLC+ IP：** 在分頁頂部輸入跑 QLC+ 的電腦 IP 與 Port `9999` → 點 **連線實體 QLC+**（QLC+ 啟動需加 `-w`）。
- [ ] **對照 QLC+ 設定每顆燈的 DMX 位址：**
  - 打開 QLC+ 的 **Fixture Manager**，記下每顆燈的 **Address（起始位址，如 1, 11, 21...）** 與各通道順序（例如 Moving Head 的 `Pan / Tilt / Dimmer / R / G / B / W / Zoom` 是從起始位址加幾）。
  - 在網頁平面圖點選該顆燈 → 展開右側 **⚙️ DMX 位址與通道偏移設定** → 填入並點 **儲存此燈 DMX 設定**（自動存於 `data/lighting-config.json`）。
- [ ] **調整燈位與定焦測試：**
  - 勾選 **🖐️ 拖曳調整燈位** 把 10 顆燈排成教會實際位置（2.5% 網格磁吸）。
  - 勾選 **🎯 點擊舞台定焦** 直接點講台位置，測試 4 顆 Moving Head 一起瞄準講台並調整 **🔍 光束縮放 (Zoom)**。

---

## Step 3：匯出測試報告並 Push 回 GitHub（給我們 Debug 用）

1. 在網頁右下角按 **📥 儲存測試報告 (Save Report)**，輸入簡短測試心得。
2. 回到有網路的環境，在 MacBook 終端機執行：

```bash
git add logs/reports/
git commit -m "Add church hardware check & test report"
git push origin main
```

Push 後跟我說一聲，我直接 `git pull` 讀報告幫你分析與調校！
