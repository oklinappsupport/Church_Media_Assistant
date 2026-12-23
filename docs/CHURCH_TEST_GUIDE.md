# 教會現場測試與回傳 Log 指南 / Church Test & Log Push-Back Guide

這份清單給你帶 **MacBook** 去教會測試 **「音控執事」 + Allen & Heath Qu-24** 時照著做，並在測完後一鍵把診斷報告 push 回 GitHub 方便我們一起 debug。

---

## 1. 事前準備（在家或有網路時先拉最新程式）

```bash
git clone https://github.com/oklinappsupport/Church_Media_Assistant.git
# 如果已經 clone 過：
cd Church_Media_Assistant
git pull origin main

# 確認 Node.js 版本 >= 22.13 並跑一次自動化測試
node -v
npm test
```

---

## 2. 教會現場接線（MacBook + Qu-24）

> **重要提醒：** Qu-24 同時只允許 **1 個 TCP MIDI 控制端**（Port `51325`）。連線前請先關掉其他 iPad 上的 **Qu-Pad / Qu-You**。

1. **網路連線（控台控制 + 音量儀表）：**
   - 讓 MacBook 連上 Qu-24 所在的網路（Wi-Fi 或透過 USB-to-Ethernet 接線）。
   - *(若想同時保有網路給 Chrome 語音辨識：MacBook 連教會 Wi-Fi + 用 USB 網卡接 Qu-24，並將 Qu-24 那張網卡的 Router/Gateway 留白。)*
2. **USB-B 音訊（音控台麥克風 → MacBook）：**
   - 將音控台麥克風（XLR）插進 Qu-24 空軌（例如 `CH24`）。
   - 在 Qu-24 上把這軌的 **Main LR Assign** 與 **直播母線 (Mix 9–10)** 關掉（確保指令不會進現場或直播）。
   - 接上 **USB-B 線**（Qu-24 背面 → MacBook，macOS 免裝驅動）。
   - 在 Qu-24 進入 **`Setup → I/O Patch → USB Audio`**，把該軌指派到 **`USB 1`（或 `USB 1 & 2`）**。
   - 在 MacBook **系統設定 → 聲音 → 輸入** 選擇 **`Qu-24`**。

---

## 3. 測試步驟（建議非主日聚會時段進行）

啟動伺服器並用 Chrome / Safari 打開 **http://127.0.0.1:3456**：

```bash
npm start
```

依序確認以下項目（系統會自動在 `logs/session-*.jsonl` 記錄所有事件與每 5 秒儀表摘要）：

- [ ] **頻道設定：** 點右上角 **⚙️ 頻道設定**，點選教會實際的 Qu-24 軌道並點 **儲存並套用**（存在 `data/channel-map.json`）。
- [ ] **唯讀連線同步：** 展開 **「切換至實體 Qu-24 控台連線 (TCP 51325)」**，輸入 Qu-24 IP（例 `192.168.1.24`）→ 點 **連線 Qu-24**。
  - 確認狀態顯示 `Qu-24 synced (31/31 channels)`。
  - 確認畫面上的靜音與推桿 dB 與實體控台一致（連線時不會送出任何寫入指令）。
- [ ] **單軌靜音 + 讀回確認（Step 1 門檻）：**
  - 點 **啟用實體控制 (Enable Live Control)**。
  - 選一個安全/測試軌道切換靜音（或說 **「音控執事，打開牧師麥克風」**），確認實體控台 MUTE 燈真的變化，且右側紀錄出現成功確認。
- [ ] **還原測試 (Undo)：**
  - 點 **還原 (Undo)**（或說 **「音控執事，還原」**），確認實體控台回到原本狀態。
- [ ] **安全攔截測試：**
  - 輸入或說 **「音控執事，把牧師的 Gain 調高」** 與 **「全部靜音」**，確認被紅色安全攔截且控台完全沒動。
- [ ] **±2 dB 微調測試（選測）：**
  - 對未靜音的測試軌點 `+2 dB` / `-2 dB`，確認控台電動推桿小幅移動，並按 Undo 退回。

---

## 4. 匯出測試報告並 Push 回 GitHub（給我們 Debug 用）

測試結束後（無論成功或遇到任何錯誤、斷線、讀回逾時）：

1. 在網頁右下角「操作與安全紀錄」按 **📥 儲存測試報告 (Save Report)**。
2. 在彈出視窗輸入簡短備註（例如：`MacBook 連 Qu-24 1.97，同步成功，CH1 靜音與 Undo OK，但 USB 音訊還沒收到`）。
3. 系統會自動把去敏化（scrubbed）後的完整報告存到 **`logs/reports/report-YYYY-MM-DD_HHMMSS.json`**。
   - *(原始 `logs/session-*.jsonl` 與 `data/channel-map.json` 已被 `.gitignore` 忽略，不會誤傳雜訊。)*
4. 回到有網路的環境，在 MacBook 終端機執行這三行把報告 push 回 GitHub：

```bash
git add logs/reports/
git commit -m "Add church Qu-24 test report"
git push origin main
```

Push 完成後跟我說一聲，我直接 `git pull` 讀這份報告就能精準分析 Qu-24 韌體回應、讀回時間、儀表門檻與任何錯誤！
