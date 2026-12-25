let lang = 'zh'; // 'zh' | 'en'
let activeTab = 'sound'; // 'sound' | 'lighting'
let latest = null;
let wakeListening = false;
let recognition = null;
let lastRenderedMsgId = null;
let selectedFixtureIds = new Set(['colorado-1']);
let draggingFixtureId = null;
let xyDragging = false;

const $ = (id) => document.getElementById(id);

async function apiRequest(url, method = 'POST', body = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

const postJson = (url, body = {}) => apiRequest(url, 'POST', body);

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function speakReply(text) {
  if (!$('chkTts').checked || !text || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = lang === 'zh' ? 'zh-TW' : 'en-US';
  utter.rate = 1.08;
  window.speechSynthesis.speak(utter);
}

async function sendVoiceOrChat(transcript, requireWakeWord = false, via = 'voice') {
  const res = await postJson('/api/voice', { transcript, requireWakeWord, via });
  if (res.triggered || !requireWakeWord) {
    const reply = lang === 'zh' ? res.replyZh : res.replyEn;
    if (reply && via === 'voice') speakReply(reply);
  }
}

function meterPercent(db) {
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

function renderChat(messages) {
  const box = $('chatThread');
  const shouldScroll =
    messages.length > 0 && messages.at(-1).id !== lastRenderedMsgId;
  lastRenderedMsgId = messages.at(-1)?.id ?? null;

  box.innerHTML = messages
    .map((m) => {
      const time = new Date(m.at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      const who =
        m.role === 'user'
          ? m.via === 'voice'
            ? lang === 'zh'
              ? '🎙️ 你（語音）'
              : '🎙️ You (Voice)'
            : lang === 'zh'
              ? '⌨️ 你'
              : '⌨️ You'
          : lang === 'zh'
            ? `🤖 ${latest?.wakeWord || '音控執事'}`
            : `🤖 ${latest?.wakeWord || 'Sound Deacon'}`;
      const text = lang === 'zh' ? m.textZh : m.textEn;
      return `
        <div class="chat-msg ${m.role} ${m.status || ''}">
          <div class="chat-meta">${escapeHtml(who)} · ${time}</div>
          <div>${escapeHtml(text)}</div>
        </div>
      `;
    })
    .join('');

  if (shouldScroll) {
    box.scrollTop = box.scrollHeight;
  }
}

function render(snap) {
  latest = snap;

  // Header & status dot
  const dot = $('statusDot');
  dot.className = 'brand-dot';
  if (snap.qu.phase === 'readonly') dot.classList.add('readonly');
  if (snap.qu.phase === 'error' || snap.qu.phase === 'disconnected')
    dot.classList.add('error');

  $('appTitle').textContent =
    lang === 'zh'
      ? `${snap.wakeWord} · Qu-24 音控助理`
      : `${snap.wakeWord} · Qu-24 Sound Assistant`;

  $('connectionMsg').textContent = `${
    snap.qu.transportKind === 'simulator' ? 'Simulator' : 'Qu-24 TCP'
  } · ${snap.qu.message}`;

  // AI mode pill
  const aiPill = $('aiModeBadge');
  aiPill.classList.toggle('online', snap.aiOnlineHint);
  aiPill.textContent = snap.aiOnlineHint
    ? lang === 'zh'
      ? '離線指令 + 線上 AI 問答'
      : 'Offline Cmds + Online AI'
    : lang === 'zh'
      ? '100% 離線模式'
      : '100% Offline Mode';

  // Hold & Undo
  const btnHold = $('btnHold');
  btnHold.classList.toggle('active', snap.hold);
  btnHold.textContent = snap.hold
    ? lang === 'zh'
      ? '已暫停 (點此恢復)'
      : 'HOLD ACTIVE (Resume)'
    : lang === 'zh'
      ? '暫停監控 (Hold)'
      : 'Hold Monitor';

  $('btnUndo').disabled = !snap.qu.canUndo || snap.qu.phase !== 'live';
  $('chkMonitor').checked = snap.monitorEnabled;
  if (document.activeElement !== $('wakeWordInput')) {
    $('wakeWordInput').value = snap.wakeWord;
  }

  $('btnEnableLive').style.display =
    snap.qu.phase === 'readonly' ? 'inline-block' : 'none';

  // Peak badge
  const peakEl = $('peakBadge');
  peakEl.textContent = `Peak: ${snap.qu.peak.toFixed(1)} dB`;
  peakEl.classList.toggle('hot', snap.qu.peak >= -3);

  // QLC+ Lighting Hub
  if (snap.lighting) {
    $('lightingStatusMsg').textContent = `${
      snap.lighting.mode === 'simulator' ? 'Simulator' : 'QLC+ WS'
    } · ${snap.lighting.message}`;
    $('chkLinkLight').checked = snap.lighting.linkWithSound;
    $('btnUndoLight').disabled = !snap.lighting.previousSceneKey;
    if (document.activeElement !== $('qlcHostInput')) {
      $('qlcHostInput').value = snap.lighting.host || '127.0.0.1';
    }
    if (document.activeElement !== $('qlcPortInput')) {
      $('qlcPortInput').value = String(snap.lighting.port || 9999);
    }
    $('lightSceneGrid').innerHTML = snap.lighting.scenes
      .map((s) => {
        const active = snap.lighting.activeSceneKey === s.key;
        const label = lang === 'zh' ? s.labelZh : s.labelEn;
        const fnObj = snap.lighting.discoveredFunctions.find(
          (f) => f.id === s.qlcFunctionId,
        );
        const fnLabel = fnObj
          ? `#${fnObj.id} ${fnObj.name}`
          : `QLC+ Function #${s.qlcFunctionId}`;
        const linkBadge =
          s.linkedCue !== 'none'
            ? `<span class="light-link-badge">🔗 ${
                s.linkedCue === 'worship'
                  ? lang === 'zh'
                    ? '敬拜連動'
                    : 'Worship Cue'
                  : lang === 'zh'
                    ? '講道連動'
                    : 'Sermon Cue'
              }</span>`
            : '';
        return `
          <button type="button" class="light-btn ${active ? 'active' : ''}" data-light-scene="${escapeHtml(s.key)}">
            <div class="light-btn-head">
              <span class="light-swatch" style="background:${escapeHtml(s.color)}"></span>
              <span>${escapeHtml(label)}</span>
            </div>
            <div class="light-meta">${escapeHtml(fnLabel)}</div>
            ${linkBadge}
          </button>
        `;
      })
      .join('');
    renderFloorPlan(snap.lighting.fixtures || []);
    renderFixtureInspector(snap.lighting.fixtures || []);
  }

  // Scenarios highlight
  for (const btn of $('scenarioButtons').querySelectorAll('button')) {
    btn.classList.toggle('active', btn.dataset.scenario === snap.scenario);
  }

  // Unified chat thread
  renderChat(snap.messages || []);

  // Alerts
  const alertsEl = $('alertsList');
  if (!snap.alerts.length) {
    alertsEl.innerHTML = `<div class="empty-state">${
      lang === 'zh'
        ? '目前聲音平衡正常，無異常提醒。'
        : 'All monitored channels look balanced.'
    }</div>`;
  } else {
    alertsEl.innerHTML = snap.alerts
      .map((a) => {
        const title = lang === 'zh' ? a.titleZh : a.titleEn;
        const detail = lang === 'zh' ? a.detailZh : a.detailEn;
        const acceptBtn = a.proposedAction
          ? `<button class="btn btn-primary btn-sm" data-accept="${a.id}">${escapeHtml(
              lang === 'zh'
                ? a.proposedAction.labelZh
                : a.proposedAction.labelEn,
            )}</button>`
          : '';
        return `
          <div class="alert-card ${a.severity}">
            <div class="alert-title">${escapeHtml(title)}</div>
            <div class="alert-detail">${escapeHtml(detail)}</div>
            <div class="alert-actions">
              ${acceptBtn}
              <button class="btn btn-ghost btn-sm" data-dismiss="${a.id}">${
                lang === 'zh' ? '忽略' : 'Dismiss'
              }</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // Sunday Default preset status
  const presetBtn = $('btnLoadSundayPreset');
  if (presetBtn) presetBtn.disabled = !snap.sundayPreset;
  if ($('presetStatusText')) {
    $('presetStatusText').textContent = snap.sundayPreset
      ? lang === 'zh'
        ? `已存主日預設：${snap.sundayPreset.name}（儲存於 ${new Date(snap.sundayPreset.savedAt).toLocaleString()}）`
        : `Sunday Default saved: ${snap.sundayPreset.name} (${new Date(snap.sundayPreset.savedAt).toLocaleString()})`
      : lang === 'zh'
        ? '尚未儲存主日預設（到教會調好音後按「存為主日預設」）'
        : 'No Sunday Default saved yet. Tune on the desk, then click Save Sunday Default.';
  }

  // Channels
  $('channelGrid').innerHTML = snap.channels
    .map((ch) => {
      const label = lang === 'zh' ? ch.labelZh : ch.labelEn;
      const dbText = ch.db === null ? '--' : `${ch.db.toFixed(1)} dB`;
      const pct = meterPercent(ch.meterDb);
      const presetEntry = snap.sundayPreset?.channels?.[ch.ids[0]];
      const targetTag =
        presetEntry && typeof presetEntry.db === 'number'
          ? `<div class="target-db-tag">${
              lang === 'zh' ? '主日目標' : 'Target'
            }: ${presetEntry.db.toFixed(1)} dB</div>`
          : '';
      return `
        <div class="ch-strip ${ch.muted ? 'muted' : ''}">
          <div>
            <div class="ch-name">${escapeHtml(label)}</div>
            <div class="ch-ids">${escapeHtml(ch.ids.join(' + ').toUpperCase())}</div>
            ${targetTag}
          </div>
          <div class="meter-bar">
            <div class="meter-fill" style="width:${pct.toFixed(1)}%"></div>
          </div>
          <div class="ch-readout">
            <span>Fader: ${dbText}</span>
            <span>${ch.meterDb.toFixed(0)} dB</span>
          </div>
          <div class="ch-controls">
            <button class="btn btn-sm btn-mute ${
              ch.muted ? 'is-muted' : 'is-live'
            }" data-mute="${escapeHtml(ch.key)}" data-next="${!ch.muted}">
              ${
                ch.muted
                  ? lang === 'zh'
                    ? '🔇 已靜音 (點此開啟)'
                    : '🔇 MUTED'
                  : lang === 'zh'
                    ? '🔊 開啟中'
                    : '🔊 LIVE'
              }
            </button>
            <button class="btn btn-sm" data-nudge="${escapeHtml(ch.key)}" data-delta="-2">-2 dB</button>
            <button class="btn btn-sm" data-nudge="${escapeHtml(ch.key)}" data-delta="2">+2 dB</button>
          </div>
        </div>
      `;
    })
    .join('');

  // Activity log
  if (snap.diagnostics) {
    $('diagStatusText').textContent =
      lang === 'zh'
        ? `自動記錄中：${snap.diagnostics.sessionFile}（${snap.diagnostics.eventCount} 筆事件）`
        : `Logging: ${snap.diagnostics.sessionFile} (${snap.diagnostics.eventCount} events)`;
  }
  $('activityList').innerHTML = snap.activity
    .map((item) => {
      const time = new Date(item.at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const text = lang === 'zh' ? item.textZh : item.textEn;
      return `
        <li class="activity-item ${item.status}">
          <div class="activity-meta">${time} · ${item.source.toUpperCase()}</div>
          <div>${escapeHtml(text)}</div>
        </li>
      `;
    })
    .join('');
}

function updateStaticLanguage() {
  for (const el of document.querySelectorAll('[data-zh]')) {
    el.textContent = lang === 'zh' ? el.dataset.zh : el.dataset.en;
  }
  const wake = latest?.wakeWord || '音控執事';
  $('wakeListenLabel').textContent = wakeListening
    ? lang === 'zh'
      ? `監聽中… 說「${wake} + 指令或問題」`
      : `Listening… say "${wake}"`
    : lang === 'zh'
      ? `開啟「${wake}」常駐監聽`
      : `Start "${wake}" Wake-Word Mode`;
  if (latest) render(latest);
}

// Click-to-assign Channel Patch & Alias Editor Modal
const ALL_QU_CHANNELS = [
  ...Array.from({ length: 24 }, (_, i) => `ch${i + 1}`),
  'st1',
  'st2',
  'st3',
  'fx1',
  'fx2',
  'fx3',
  'fx4',
];

const CHANNEL_PRESETS = [
  { icon: '🎤', labelZh: '牧師麥克風', labelEn: 'Pastor Mic', group: 'speech', aliases: ['牧師', '講台', '講員', 'pastor', 'pulpit'] },
  { icon: '🎤', labelZh: '司會 / 報告', labelEn: 'MC / Host', group: 'speech', aliases: ['司會', '主持', '報告', 'mc', 'host'] },
  { icon: '🎙️', labelZh: '主領人聲', labelEn: 'Lead Vocal', group: 'vocals', aliases: ['主領', '領唱', '主唱', 'lead vocal', 'lead'] },
  { icon: '🎶', labelZh: '合聲人聲', labelEn: 'Backing Vocals', group: 'vocals', aliases: ['合聲', '和聲', '配唱', 'bgv', 'vocals'] },
  { icon: '🎹', labelZh: '鋼琴 / 鍵盤', labelEn: 'Keys / Piano', group: 'instruments', aliases: ['鋼琴', '鍵盤', '司琴', 'keys', 'piano'] },
  { icon: '🎸', labelZh: '木吉他', labelEn: 'Acoustic Guitar', group: 'instruments', aliases: ['木吉他', '吉他', 'guitar', 'acoustic'] },
  { icon: '⚡', labelZh: '電吉他', labelEn: 'Electric Guitar', group: 'instruments', aliases: ['電吉他', 'electric guitar', 'eg'] },
  { icon: '🎸', labelZh: '貝斯', labelEn: 'Bass', group: 'instruments', aliases: ['貝斯', 'bass'] },
  { icon: '🥁', labelZh: '爵士鼓', labelEn: 'Drums', group: 'instruments', aliases: ['爵士鼓', '鼓', 'drums'] },
  { icon: '🎻', labelZh: '提琴 / 弦樂', labelEn: 'Strings / Violin', group: 'instruments', aliases: ['提琴', '小提琴', '弦樂', 'violin', 'strings'] },
  { icon: '💻', labelZh: '電腦 / 影片音訊', labelEn: 'Media / Computer', group: 'instruments', aliases: ['電腦', '影片', '媒體', 'media', 'computer', 'playback'] },
];

let editorDraft = [];
let openPickerIndex = null;

function renderPresetButtons() {
  const wrap = $('presetButtons');
  wrap.innerHTML =
    CHANNEL_PRESETS.map(
      (p, i) =>
        `<button type="button" class="chip" data-add-preset="${i}">${p.icon} ${escapeHtml(
          lang === 'zh' ? p.labelZh : p.labelEn,
        )}</button>`,
    ).join('') +
    `<button type="button" class="chip chip-qa" data-add-custom="1">➕ ${
      lang === 'zh' ? '自訂來源' : 'Custom'
    }</button>`;
}

function getChannelOwnerMap(excludeIdx) {
  const owners = new Map();
  editorDraft.forEach((item, idx) => {
    if (idx === excludeIdx) return;
    for (const id of item.ids) {
      owners.set(id, lang === 'zh' ? item.labelZh : item.labelEn);
    }
  });
  return owners;
}

function renderChannelEditor() {
  renderPresetButtons();
  const listEl = $('channelEditorList');
  if (!editorDraft.length) {
    listEl.innerHTML = `<div class="empty-state">${
      lang === 'zh'
        ? '尚未設定任何軌道。點擊上方「一鍵新增」按鈕加入來源。'
        : 'No channels yet. Click a Quick Add preset above.'
    }</div>`;
    return;
  }

  listEl.innerHTML = editorDraft
    .map((ch, idx) => {
      const owners = getChannelOwnerMap(idx);
      const isPickerOpen = openPickerIndex === idx;
      const presetIdx = CHANNEL_PRESETS.findIndex(
        (p) => p.labelZh === ch.labelZh || p.labelEn === ch.labelEn,
      );

      const roleOptions =
        CHANNEL_PRESETS.map(
          (p, pi) =>
            `<option value="${pi}" ${pi === presetIdx ? 'selected' : ''}>${p.icon} ${escapeHtml(
              p.labelZh,
            )} (${escapeHtml(p.labelEn)})</option>`,
        ).join('') +
        `<option value="custom" ${presetIdx === -1 ? 'selected' : ''}>✏️ ${
          lang === 'zh' ? `自訂：${ch.labelZh || '未命名'}` : `Custom: ${ch.labelEn || 'Unnamed'}`
        }</option>`;

      const pills = ch.ids.length
        ? ch.ids
            .map(
              (id) =>
                `<button type="button" class="ed-ch-pill" data-remove-ch="${idx}:${id}" title="${
                  lang === 'zh' ? '點擊移除此軌' : 'Click to remove'
                }">${id.toUpperCase()} ×</button>`,
            )
            .join('')
        : `<span class="ed-empty-pill">${
            lang === 'zh' ? '⚠️ 尚未選擇軌道' : '⚠️ No channel picked'
          }</span>`;

      const pickerHtml = isPickerOpen
        ? `<div class="ed-picker-grid">
            ${ALL_QU_CHANNELS.map((id) => {
              const selected = ch.ids.includes(id);
              const takenBy = owners.get(id);
              const cls = selected ? 'selected' : takenBy ? 'taken' : '';
              const title = takenBy
                ? lang === 'zh'
                  ? `已被「${takenBy}」使用`
                  : `Assigned to ${takenBy}`
                : id.toUpperCase();
              return `<button type="button" class="ch-pick-btn ${cls}" data-toggle-ch="${idx}:${id}" ${
                takenBy ? 'disabled' : ''
              } title="${escapeHtml(title)}">${id.toUpperCase()}</button>`;
            }).join('')}
          </div>`
        : '';

      return `
        <div class="ed-card" data-card-idx="${idx}">
          <div class="ed-card-top">
            <div class="ed-card-left">
              <select class="ed-role-select" data-role-idx="${idx}">${roleOptions}</select>
              <div class="ed-group-seg">
                <button type="button" class="${ch.group === 'speech' ? 'active' : ''}" data-set-group="${idx}:speech">🎤 ${lang === 'zh' ? '講員' : 'Speech'}</button>
                <button type="button" class="${ch.group === 'vocals' ? 'active' : ''}" data-set-group="${idx}:vocals">🎶 ${lang === 'zh' ? '人聲' : 'Vocals'}</button>
                <button type="button" class="${ch.group === 'instruments' ? 'active' : ''}" data-set-group="${idx}:instruments">🎸 ${lang === 'zh' ? '樂器' : 'Band'}</button>
              </div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-del-card="${idx}" title="Delete">🗑️</button>
          </div>

          <div class="ed-assigned-row">
            <span class="preset-label">${lang === 'zh' ? 'Qu-24 軌道：' : 'Qu-24 Ch:'}</span>
            ${pills}
            <button type="button" class="btn btn-secondary btn-sm" data-open-picker="${idx}">
              ${
                isPickerOpen
                  ? lang === 'zh'
                    ? '▲ 收合軌道面板'
                    : '▲ Hide Picker'
                  : lang === 'zh'
                    ? '🎛️ 點選軌道 (CH1–24)'
                    : '🎛️ Pick Channels'
              }
            </button>
          </div>

          ${pickerHtml}

          <details class="ed-advanced" ${presetIdx === -1 ? 'open' : ''}>
            <summary>${lang === 'zh' ? '進階：自訂名稱 / 語音別名（選填）' : 'Advanced: Custom Name & Voice Aliases (optional)'}</summary>
            <div class="ed-advanced-fields">
              <label>
                <span>${lang === 'zh' ? '中文名稱' : 'Chinese Name'}</span>
                <input type="text" data-field="${idx}:labelZh" value="${escapeHtml(ch.labelZh)}" placeholder="例：林牧師" />
              </label>
              <label>
                <span>${lang === 'zh' ? '英文名稱' : 'English Name'}</span>
                <input type="text" data-field="${idx}:labelEn" value="${escapeHtml(ch.labelEn)}" placeholder="e.g. Pastor Lin" />
              </label>
              <label>
                <span>${lang === 'zh' ? '語音別名 (逗號分隔)' : 'Voice Aliases'}</span>
                <input type="text" data-field="${idx}:aliases" value="${escapeHtml(ch.aliases.join(', '))}" placeholder="林牧師, 牧師, pastor" />
              </label>
            </div>
          </details>
        </div>
      `;
    })
    .join('');
}

function openChannelEditor() {
  $('channelEditorError').hidden = true;
  editorDraft = (latest?.channelConfig || []).map((c) => ({
    key: c.key || '',
    labelZh: c.labelZh || '',
    labelEn: c.labelEn || '',
    ids: [...(c.ids || [])],
    group: c.group || 'instruments',
    aliases: [...(c.aliases || [])],
  }));
  openPickerIndex = null;
  renderChannelEditor();
  $('channelModal').hidden = false;
}

function closeChannelEditor() {
  $('channelModal').hidden = true;
  openPickerIndex = null;
}

async function saveChannelEditor() {
  const res = await apiRequest('/api/channels', 'PUT', { channels: editorDraft });
  if (!res.ok) {
    const errEl = $('channelEditorError');
    errEl.textContent = res.error || 'Invalid channel configuration';
    errEl.hidden = false;
    return;
  }
  closeChannelEditor();
}

// Click-to-configure QLC+ Lighting Setup Modal
const LIGHT_COLORS = ['#6366f1', '#f59e0b', '#8b5cf6', '#fde68a', '#10b981', '#ef4444', '#38bdf8', '#334155'];
const LIGHT_PRESETS = [
  { icon: '🎵', labelZh: '敬拜燈光', labelEn: 'Worship Lights', color: '#6366f1', linkedCue: 'worship', aliases: ['敬拜燈', '敬拜燈光', 'worship lights'] },
  { icon: '🎤', labelZh: '講道燈光', labelEn: 'Sermon Lights', color: '#f59e0b', linkedCue: 'sermon', aliases: ['講道燈', '講道燈光', 'sermon lights'] },
  { icon: '🙏', labelZh: '禱告燈光', labelEn: 'Prayer Lights', color: '#8b5cf6', linkedCue: 'none', aliases: ['禱告燈', '禱告燈光', 'prayer lights'] },
  { icon: '☀️', labelZh: '會堂全亮', labelEn: 'House Lights', color: '#fde68a', linkedCue: 'none', aliases: ['會堂全亮', '全亮', '開燈', 'house lights'] },
  { icon: '🌑', labelZh: '暗場', labelEn: 'Blackout', color: '#334155', linkedCue: 'none', aliases: ['暗場', '關燈', 'blackout'] },
  { icon: '⏱️', labelZh: '會前倒數燈', labelEn: 'Pre-Service', color: '#38bdf8', linkedCue: 'none', aliases: ['倒數燈', '會前燈', 'countdown'] },
];

let lightDraft = [];

function renderLightEditor() {
  $('lightPresetButtons').innerHTML = LIGHT_PRESETS.map(
    (p, i) =>
      `<button type="button" class="chip" data-add-light-preset="${i}">${p.icon} ${escapeHtml(
        lang === 'zh' ? p.labelZh : p.labelEn,
      )}</button>`,
  ).join('');

  const discovered = latest?.lighting?.discoveredFunctions || [];
  const listEl = $('lightEditorList');
  if (!lightDraft.length) {
    listEl.innerHTML = `<div class="empty-state">${
      lang === 'zh' ? '尚未設定燈光場景，請點上方一鍵新增。' : 'No lighting scenes yet.'
    }</div>`;
    return;
  }

  listEl.innerHTML = lightDraft
    .map((s, idx) => {
      const fnOptions = (
        discovered.length
          ? discovered
          : Array.from({ length: 12 }, (_, id) => ({ id, name: `Function ${id}` }))
      )
        .map(
          (fn) =>
            `<option value="${fn.id}" ${fn.id === s.qlcFunctionId ? 'selected' : ''}>#${fn.id} — ${escapeHtml(fn.name)}</option>`,
        )
        .join('');

      const swatches = LIGHT_COLORS.map(
        (c) =>
          `<button type="button" class="swatch-pick ${s.color === c ? 'active' : ''}" style="background:${c}" data-light-color="${idx}:${c}"></button>`,
      ).join('');

      return `
        <div class="ed-card">
          <div class="ed-card-top">
            <div class="ed-card-left">
              <strong>${escapeHtml(lang === 'zh' ? s.labelZh : s.labelEn)}</strong>
              <select data-light-fn="${idx}">${fnOptions}</select>
              <div class="ed-group-seg">
                <button type="button" class="${s.linkedCue === 'none' ? 'active' : ''}" data-light-cue="${idx}:none">${lang === 'zh' ? '不連動' : 'No Link'}</button>
                <button type="button" class="${s.linkedCue === 'worship' ? 'active' : ''}" data-light-cue="${idx}:worship">🎵 ${lang === 'zh' ? '敬拜連動' : 'Worship'}</button>
                <button type="button" class="${s.linkedCue === 'sermon' ? 'active' : ''}" data-light-cue="${idx}:sermon">🎤 ${lang === 'zh' ? '講道連動' : 'Sermon'}</button>
              </div>
            </div>
            <button type="button" class="btn btn-ghost btn-sm" data-del-light="${idx}">🗑️</button>
          </div>
          <div class="ed-assigned-row">
            <span class="preset-label">${lang === 'zh' ? '燈光色標：' : 'Color:'}</span>
            <div class="swatch-row">${swatches}</div>
          </div>
          <details class="ed-advanced">
            <summary>${lang === 'zh' ? '進階：自訂場景名稱 / 語音別名' : 'Advanced: Custom Name & Aliases'}</summary>
            <div class="ed-advanced-fields">
              <label>
                <span>${lang === 'zh' ? '中文名稱' : 'Chinese Name'}</span>
                <input type="text" data-light-field="${idx}:labelZh" value="${escapeHtml(s.labelZh)}" />
              </label>
              <label>
                <span>${lang === 'zh' ? '英文名稱' : 'English Name'}</span>
                <input type="text" data-light-field="${idx}:labelEn" value="${escapeHtml(s.labelEn)}" />
              </label>
              <label>
                <span>${lang === 'zh' ? '語音別名' : 'Voice Aliases'}</span>
                <input type="text" data-light-field="${idx}:aliases" value="${escapeHtml(s.aliases.join(', '))}" />
              </label>
            </div>
          </details>
        </div>
      `;
    })
    .join('');
}

function openLightingEditor() {
  $('lightEditorError').hidden = true;
  lightDraft = (latest?.lighting?.scenes || []).map((s) => ({
    ...s,
    aliases: [...(s.aliases || [])],
  }));
  renderLightEditor();
  $('lightingModal').hidden = false;
}

function closeLightingEditor() {
  $('lightingModal').hidden = true;
}

async function saveLightingEditor() {
  const res = await apiRequest('/api/lighting/config', 'PUT', { scenes: lightDraft });
  if (!res.ok) {
    const errEl = $('lightEditorError');
    errEl.textContent = res.error || 'Invalid lighting config';
    errEl.hidden = false;
    return;
  }
  closeLightingEditor();
}

// 2D Stage Floor Plan & Smart Fixture Inspector
const GRID_STEP_X = 2.5; // Finer 2.5% horizontal snap (40 columns)
const GRID_STEP_Y = 2.5; // Finer 2.5% vertical snap (40 rows)
const snapGridX = (pct) =>
  Math.max(5, Math.min(95, Math.round(pct / GRID_STEP_X) * GRID_STEP_X));
const snapGridY = (pct) =>
  Math.max(7.5, Math.min(92.5, Math.round(pct / GRID_STEP_Y) * GRID_STEP_Y));
let dragPos = null; // { id, x, y } held during active drag so SSE never resets DOM

const FIXTURE_COLOR_PRESETS = [
  { labelZh: '講道暖白', labelEn: 'Warm White', hex: '#ffe1af', r: 255, g: 225, b: 175, w: 220 },
  { labelZh: '自然白', labelEn: 'Daylight', hex: '#fff8f0', r: 255, g: 248, b: 240, w: 255 },
  { labelZh: '禱告暖橘', labelEn: 'Amber', hex: '#ff8c1e', r: 255, g: 140, b: 30, w: 20 },
  { labelZh: '敬拜深藍', labelEn: 'Worship Blue', hex: '#3264ff', r: 50, g: 100, b: 255, w: 0 },
  { labelZh: '敬拜紫', labelEn: 'Purple', hex: '#a546ff', r: 165, g: 70, b: 255, w: 0 },
  { labelZh: '青藍', labelEn: 'Cyan', hex: '#1edcf0', r: 30, g: 220, b: 240, w: 0 },
  { labelZh: '柔和粉紫', labelEn: 'Rose', hex: '#ec4899', r: 236, g: 72, b: 153, w: 0 },
  { labelZh: '翠綠點綴', labelEn: 'Emerald', hex: '#10b981', r: 16, g: 185, b: 129, w: 0 },
  { labelZh: '熱情紅', labelEn: 'Deep Red', hex: '#ef4444', r: 239, g: 68, b: 68, w: 0 },
];

function fixtureCssColor(v) {
  const r = Math.min(255, Math.round(v.r + v.w * 0.45));
  const g = Math.min(255, Math.round(v.g + v.w * 0.42));
  const b = Math.min(255, Math.round(v.b + v.w * 0.35));
  return `rgb(${r}, ${g}, ${b})`;
}

function renderFloorPlan(fixtures) {
  const wrap = $('floorPlanFixtures');
  const beamsWrap = $('floorPlanBeams');
  if (!wrap || draggingFixtureId) return; // Never clobber DOM during active drag!

  // Render glowing floor spots & beam rays for Moving Heads so you see where light lands
  if (beamsWrap) {
    const spots = [];
    const lines = [];
    for (const fx of fixtures) {
      if (fx.type !== 'moving_head' || fx.values.dimmer <= 0) continue;
      const color = fixtureCssColor(fx.values);
      const angleDeg = ((fx.values.pan - 128) / 128) * 75;
      const rad = (angleDeg * Math.PI) / 180;
      const reach = 12 + ((fx.values.tilt - 20) / 235) * 42;
      const spotX = Math.max(4, Math.min(96, fx.x + Math.sin(rad) * reach));
      const spotY = Math.max(6, Math.min(94, fx.y + Math.cos(rad) * reach));
      const zoomVal = fx.values.zoom ?? 110;
      const spotSize = Math.round(28 + (zoomVal / 255) * 78);
      const spotOpacity = (0.14 + (fx.values.dimmer / 100) * 0.34).toFixed(2);
      spots.push(
        `<div class="beam-spot" style="left:${spotX.toFixed(1)}%;top:${spotY.toFixed(1)}%;width:${spotSize}px;height:${spotSize}px;background:${color};opacity:${spotOpacity}"></div>`,
      );
      lines.push(
        `<line x1="${fx.x}" y1="${fx.y}" x2="${spotX.toFixed(1)}" y2="${spotY.toFixed(1)}" stroke="${color}" stroke-opacity="0.35" stroke-width="${(0.5 + (zoomVal / 255) * 1.4).toFixed(1)}" />`,
      );
    }
    beamsWrap.innerHTML = `
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" style="position:absolute;inset:0;width:100%;height:100%">
        ${lines.join('')}
      </svg>
      ${spots.join('')}
    `;
  }

  wrap.innerHTML = fixtures
    .map((fx) => {
      const selected = selectedFixtureIds.has(fx.id);
      const color = fixtureCssColor(fx.values);
      const glow = Math.round((fx.values.dimmer / 100) * 28);
      const opacity = 0.22 + (fx.values.dimmer / 100) * 0.78;
      const icon =
        fx.type === 'colorado' ? '🔆' : fx.type === 'washer' ? '🎨' : '🔦';
      const label = lang === 'zh' ? fx.nameZh : fx.nameEn;

      return `
        <div class="fx-node type-${fx.type} ${selected ? 'selected' : ''}"
             data-fx-id="${escapeHtml(fx.id)}"
             style="left:${fx.x}%;top:${fx.y}%">
          <div class="fx-disc" style="background:${color};opacity:${opacity.toFixed(2)};box-shadow:0 0 ${glow}px ${color}">
            <span>${icon}</span>
          </div>
          <div class="fx-label">${escapeHtml(label)} · ${fx.values.dimmer}%</div>
          <div class="fx-dmx">DMX ${fx.dmxStart}</div>
        </div>
      `;
    })
    .join('');
}

function renderFixtureInspector(fixtures) {
  const body = $('inspectorBody');
  if (!body) return;
  // Do not clobber active text inputs while typing DMX address
  if (body.contains(document.activeElement) && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'range') {
    return;
  }
  const selected = fixtures.filter((f) => selectedFixtureIds.has(f.id));
  $('inspectorCount').textContent =
    lang === 'zh' ? `已選 ${selected.length} 燈` : `${selected.length} selected`;

  if (!selected.length) {
    body.innerHTML = `<div class="empty-state">${
      lang === 'zh'
        ? '請在左側平面圖點選任一顆燈（或上方群組按鈕）來控制亮度、顏色與搖頭方向。'
        : 'Click any fixture on the floor plan (or a group button) to control it.'
    }</div>`;
    return;
  }

  const first = selected[0];
  const hasMover = selected.some((f) => f.type === 'moving_head');
  const titleText =
    selected.length === 1
      ? `${lang === 'zh' ? first.nameZh : first.nameEn} (DMX ${first.dmxStart})`
      : lang === 'zh'
        ? `批次控制 ${selected.length} 顆燈`
        : `Controlling ${selected.length} Fixtures`;
  $('inspectorTitle').textContent = titleText;

  const colorButtons = FIXTURE_COLOR_PRESETS.map((c, i) => {
    const isMatch =
      Math.abs(first.values.r - c.r) <= 18 &&
      Math.abs(first.values.g - c.g) <= 18 &&
      Math.abs(first.values.b - c.b) <= 18;
    return `
      <button type="button"
              class="color-opt-btn ${isMatch ? 'active' : ''}"
              data-fx-color="${i}"
              style="background:linear-gradient(135deg, ${c.hex}33, #1e2530 70%);border-color:${isMatch ? '#fff' : c.hex + '88'}">
        <span class="color-opt-dot" style="background:${c.hex};box-shadow:0 0 8px ${c.hex}"></span>
        <span>${escapeHtml(lang === 'zh' ? c.labelZh : c.labelEn)}</span>
      </button>
    `;
  }).join('');

  const panDeg = Math.round((first.values.pan / 255) * 540);
  const tiltDeg = Math.round((first.values.tilt / 255) * 270);
  const zoomVal = first.values.zoom ?? 110;
  const zoomPct = Math.round((zoomVal / 255) * 100);

  const xyHtml = hasMover
    ? `
      <div class="insp-section">
        <div class="insp-head">
          <span>🔦 ${lang === 'zh' ? 'Moving Head 方向 (Pan 左右 / Tilt 上下)' : 'Moving Head Pan / Tilt'}</span>
          <span class="subtitle">Pan ${first.values.pan} (${panDeg}°) · Tilt ${first.values.tilt} (${tiltDeg}°)</span>
        </div>
        <div class="xy-pad-wrap">
          <div>
            <div class="xy-axis-label">↑ ${lang === 'zh' ? '抬頭 / 往後牆 (Tilt 0)' : 'Up / Back (Tilt 0)'}</div>
            <div id="moverXyPad" class="xy-pad">
              <div class="xy-dot" style="left:${((first.values.pan / 255) * 100).toFixed(1)}%;top:${((first.values.tilt / 255) * 100).toFixed(1)}%"></div>
            </div>
            <div class="xy-axis-label">← ${lang === 'zh' ? '左轉 Pan 0–540° 右轉' : 'Left Pan 0–540° Right'} →</div>
          </div>
          <div class="xy-presets">
            <button type="button" class="btn btn-sm" data-xy-preset="128,175">🎤 ${lang === 'zh' ? '照講台 (Pulpit)' : 'Aim Pulpit'}</button>
            <button type="button" class="btn btn-sm" data-xy-preset="128,128">🎯 ${lang === 'zh' ? '居中正照' : 'Center'}</button>
            <button type="button" class="btn btn-sm" data-xy-preset="85,140">↙️ ${lang === 'zh' ? '偏左舞台' : 'Stage Left'}</button>
            <button type="button" class="btn btn-sm" data-xy-preset="170,140">↘️ ${lang === 'zh' ? '偏右舞台' : 'Stage Right'}</button>
            <button type="button" class="btn btn-sm" data-xy-preset="128,45">✨ ${lang === 'zh' ? '向上打背景' : 'Back Wall'}</button>
          </div>
        </div>
      </div>

      <div class="insp-section">
        <div class="insp-head">
          <span>🔍 ${lang === 'zh' ? '光束縮放 (Zoom：聚光 ↔ 廣角散光)' : 'Beam Zoom (Spot ↔ Wash)'}</span>
          <span>${zoomPct}% (DMX ${zoomVal})</span>
        </div>
        <div class="slider-row">
          <span>${lang === 'zh' ? '聚光' : 'Spot'}</span>
          <input type="range" min="0" max="255" value="${zoomVal}" data-fx-slider="zoom" />
          <span>${lang === 'zh' ? '廣角' : 'Wide'}</span>
        </div>
        <div class="quick-chips">
          <button type="button" class="chip" data-fx-zoom="38">🎯 ${lang === 'zh' ? '聚光 15%' : 'Spot 15%'}</button>
          <button type="button" class="chip" data-fx-zoom="128">⚖️ ${lang === 'zh' ? '標準 50%' : 'Medium 50%'}</button>
          <button type="button" class="chip" data-fx-zoom="230">🌊 ${lang === 'zh' ? '廣角洗光 90%' : 'Wide Wash 90%'}</button>
        </div>
      </div>
    `
    : '';

  const dmxSetupHtml =
    selected.length === 1
      ? `
        <details class="ed-advanced">
          <summary>⚙️ ${lang === 'zh' ? 'DMX 位址與通道偏移設定（對照 QLC+ Fixture 設定）' : 'DMX Start Address & Channel Offsets (match QLC+)'}</summary>
          <div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">
            <div class="dmx-grid">
              <label><span>DMX Start</span><input id="dmxStartInp" type="number" min="1" max="512" value="${first.dmxStart}" /></label>
              <label><span>Dimmer +</span><input id="dmxOffDim" type="number" min="0" max="32" value="${first.offsets.dimmer ?? ''}" /></label>
              <label><span>R +</span><input id="dmxOffR" type="number" min="0" max="32" value="${first.offsets.r ?? ''}" /></label>
              <label><span>G +</span><input id="dmxOffG" type="number" min="0" max="32" value="${first.offsets.g ?? ''}" /></label>
              <label><span>B +</span><input id="dmxOffB" type="number" min="0" max="32" value="${first.offsets.b ?? ''}" /></label>
              <label><span>W +</span><input id="dmxOffW" type="number" min="0" max="32" value="${first.offsets.w ?? ''}" /></label>
              ${
                first.type === 'moving_head'
                  ? `<label><span>Pan +</span><input id="dmxOffPan" type="number" min="0" max="32" value="${first.offsets.pan ?? ''}" /></label>
                     <label><span>Tilt +</span><input id="dmxOffTilt" type="number" min="0" max="32" value="${first.offsets.tilt ?? ''}" /></label>
                     <label><span>Zoom +</span><input id="dmxOffZoom" type="number" min="0" max="32" value="${first.offsets.zoom ?? ''}" /></label>`
                  : ''
              }
            </div>
            <button type="button" class="btn btn-secondary btn-sm" id="btnSaveFixtureDmx">${
              lang === 'zh' ? '儲存此燈 DMX 設定' : 'Save DMX Patch'
            }</button>
          </div>
        </details>
      `
      : '';

  body.innerHTML = `
    <div class="insp-section">
      <div class="insp-head">
        <span>☀️ ${lang === 'zh' ? '亮度 (Dimmer)' : 'Dimmer'}</span>
        <span>${first.values.dimmer}%</span>
      </div>
      <div class="slider-row">
        <span>0–100%</span>
        <input type="range" min="0" max="100" value="${first.values.dimmer}" data-fx-slider="dimmer" />
      </div>
      <div class="quick-chips">
        <button type="button" class="chip" data-fx-dim="0">🌑 0% (關)</button>
        <button type="button" class="chip" data-fx-dim="30">30%</button>
        <button type="button" class="chip" data-fx-dim="65">65%</button>
        <button type="button" class="chip" data-fx-dim="100">☀️ 100%</button>
      </div>
    </div>

    <div class="insp-section">
      <div class="insp-head">
        <span>🎨 ${lang === 'zh' ? '燈光顏色（點選套用）' : 'Lighting Color (Tap to Apply)'}</span>
      </div>
      <div class="color-swatch-grid">${colorButtons}</div>
      <details class="ed-advanced">
        <summary>🎛️ ${lang === 'zh' ? '進階：RGBW 細部拉桿微調' : 'Advanced: RGBW Fine Sliders'}</summary>
        <div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
          <div class="slider-row"><span>Red</span><input type="range" min="0" max="255" value="${first.values.r}" data-fx-slider="r" /><span>${first.values.r}</span></div>
          <div class="slider-row"><span>Green</span><input type="range" min="0" max="255" value="${first.values.g}" data-fx-slider="g" /><span>${first.values.g}</span></div>
          <div class="slider-row"><span>Blue</span><input type="range" min="0" max="255" value="${first.values.b}" data-fx-slider="b" /><span>${first.values.b}</span></div>
          <div class="slider-row"><span>White</span><input type="range" min="0" max="255" value="${first.values.w}" data-fx-slider="w" /><span>${first.values.w}</span></div>
        </div>
      </details>
    </div>

    ${xyHtml}
    ${dmxSetupHtml}
  `;
}

function sendSelectedFixtureValues(values) {
  const ids = [...selectedFixtureIds];
  if (!ids.length) return;
  void postJson('/api/lighting/fixtures/values', { ids, values });
}

function switchTab(tab) {
  activeTab = tab;
  $('tabBtnSound').classList.toggle('active', tab === 'sound');
  $('tabBtnLighting').classList.toggle('active', tab === 'lighting');
  $('tabPanelSound').hidden = tab !== 'sound';
  $('tabPanelLighting').hidden = tab !== 'lighting';
}

// Web Speech API (Chrome / Edge / Safari)
function getSpeechRecognition() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function startContinuousWakeListen() {
  const SR = getSpeechRecognition();
  if (!SR) {
    alert('This browser does not support Web Speech API. Use Chrome/Edge or type in the chat box.');
    return;
  }
  wakeListening = true;
  $('btnWakeListen').classList.add('btn-listening');
  updateStaticLanguage();

  const rec = new SR();
  rec.lang = lang === 'zh' ? 'zh-TW' : 'en-US';
  rec.continuous = true;
  rec.interimResults = false;
  rec.onresult = (event) => {
    const last = event.results[event.results.length - 1];
    if (last && last.isFinal) {
      const transcript = last[0].transcript.trim();
      if (transcript) void sendVoiceOrChat(transcript, true, 'voice');
    }
  };
  rec.onerror = () => {
    if (wakeListening) setTimeout(() => { try { rec.start(); } catch {} }, 600);
  };
  rec.onend = () => {
    if (wakeListening) setTimeout(() => { try { rec.start(); } catch {} }, 300);
  };
  recognition = rec;
  rec.start();
}

function stopContinuousWakeListen() {
  wakeListening = false;
  $('btnWakeListen').classList.remove('btn-listening');
  if (recognition) {
    try { recognition.stop(); } catch {}
    recognition = null;
  }
  updateStaticLanguage();
}

function runSinglePushToTalk() {
  const SR = getSpeechRecognition();
  if (!SR) {
    alert('Web Speech API not supported in this browser. Try Chrome/Edge or type below.');
    return;
  }
  if (wakeListening) stopContinuousWakeListen();
  const btn = $('btnPtt');
  btn.classList.add('btn-listening');

  const rec = new SR();
  rec.lang = lang === 'zh' ? 'zh-TW' : 'en-US';
  rec.continuous = false;
  rec.interimResults = false;
  rec.onresult = (event) => {
    const transcript = event.results[0]?.[0]?.transcript?.trim();
    if (transcript) void sendVoiceOrChat(transcript, false, 'voice');
  };
  rec.onend = () => btn.classList.remove('btn-listening');
  rec.onerror = () => btn.classList.remove('btn-listening');
  rec.start();
}

// Event bindings
$('btnWakeListen').addEventListener('click', () => {
  if (wakeListening) stopContinuousWakeListen();
  else startContinuousWakeListen();
});

$('btnPtt').addEventListener('click', runSinglePushToTalk);

$('btnSaveWake').addEventListener('click', async () => {
  const wakeWord = $('wakeWordInput').value.trim();
  if (wakeWord) {
    await postJson('/api/settings', { wakeWord });
    updateStaticLanguage();
  }
});

$('textCmdForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('textCmdInput').value.trim();
  if (!text) return;
  $('textCmdInput').value = '';
  await sendVoiceOrChat(text, false, 'text');
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    void sendVoiceOrChat(chip.dataset.cmd, false, 'text');
  });
});

$('btnEditChannelsInline').addEventListener('click', openChannelEditor);
$('btnSaveSundayPreset').addEventListener('click', async () => {
  const res = await postJson('/api/preset/save', { name: 'Sunday Default' });
  if (!res.ok) alert(res.error || 'Failed to save Sunday Default');
});
$('btnLoadSundayPreset').addEventListener('click', async () => {
  const res = await postJson('/api/preset/load');
  if (!res.ok && res.replyZh) alert(lang === 'zh' ? res.replyZh : res.replyEn);
});
$('btnCloseModal').addEventListener('click', closeChannelEditor);
$('btnCancelModal').addEventListener('click', closeChannelEditor);
$('btnSaveChannels').addEventListener('click', saveChannelEditor);
$('btnResetChannels').addEventListener('click', async () => {
  await postJson('/api/channels/reset');
  setTimeout(openChannelEditor, 120);
});

$('presetButtons').addEventListener('click', (e) => {
  const presetBtn = e.target.closest('button[data-add-preset]');
  if (presetBtn) {
    const p = CHANNEL_PRESETS[Number(presetBtn.dataset.addPreset)];
    if (!p) return;
    editorDraft.push({
      key: '',
      labelZh: p.labelZh,
      labelEn: p.labelEn,
      ids: [],
      group: p.group,
      aliases: [...p.aliases],
    });
    openPickerIndex = editorDraft.length - 1;
    renderChannelEditor();
    $('channelEditorList').scrollTop = $('channelEditorList').scrollHeight;
    return;
  }
  if (e.target.closest('button[data-add-custom]')) {
    editorDraft.push({
      key: '',
      labelZh: '',
      labelEn: '',
      ids: [],
      group: 'instruments',
      aliases: [],
    });
    openPickerIndex = editorDraft.length - 1;
    renderChannelEditor();
    $('channelEditorList').scrollTop = $('channelEditorList').scrollHeight;
  }
});

$('channelEditorList').addEventListener('click', (e) => {
  const delBtn = e.target.closest('button[data-del-card]');
  if (delBtn) {
    const idx = Number(delBtn.dataset.delCard);
    editorDraft.splice(idx, 1);
    if (openPickerIndex === idx) openPickerIndex = null;
    else if (openPickerIndex !== null && openPickerIndex > idx) openPickerIndex--;
    renderChannelEditor();
    return;
  }

  const grpBtn = e.target.closest('button[data-set-group]');
  if (grpBtn) {
    const [idxStr, group] = grpBtn.dataset.setGroup.split(':');
    editorDraft[Number(idxStr)].group = group;
    renderChannelEditor();
    return;
  }

  const openBtn = e.target.closest('button[data-open-picker]');
  if (openBtn) {
    const idx = Number(openBtn.dataset.openPicker);
    openPickerIndex = openPickerIndex === idx ? null : idx;
    renderChannelEditor();
    return;
  }

  const removePill = e.target.closest('button[data-remove-ch]');
  if (removePill) {
    const [idxStr, chId] = removePill.dataset.removeCh.split(':');
    const item = editorDraft[Number(idxStr)];
    item.ids = item.ids.filter((id) => id !== chId);
    renderChannelEditor();
    return;
  }

  const pickBtn = e.target.closest('button[data-toggle-ch]');
  if (pickBtn) {
    const [idxStr, chId] = pickBtn.dataset.toggleCh.split(':');
    const item = editorDraft[Number(idxStr)];
    if (item.ids.includes(chId)) {
      item.ids = item.ids.filter((id) => id !== chId);
    } else {
      item.ids.push(chId);
      item.ids.sort((a, b) => ALL_QU_CHANNELS.indexOf(a) - ALL_QU_CHANNELS.indexOf(b));
    }
    $('channelEditorError').hidden = true;
    renderChannelEditor();
  }
});

$('channelEditorList').addEventListener('change', (e) => {
  const roleSel = e.target.closest('select[data-role-idx]');
  if (roleSel) {
    const idx = Number(roleSel.dataset.roleIdx);
    const val = roleSel.value;
    if (val !== 'custom') {
      const p = CHANNEL_PRESETS[Number(val)];
      if (p) {
        editorDraft[idx].labelZh = p.labelZh;
        editorDraft[idx].labelEn = p.labelEn;
        editorDraft[idx].group = p.group;
        editorDraft[idx].aliases = [...p.aliases];
        renderChannelEditor();
      }
    }
  }
});

$('channelEditorList').addEventListener('input', (e) => {
  const inp = e.target.closest('input[data-field]');
  if (!inp) return;
  const [idxStr, field] = inp.dataset.field.split(':');
  const item = editorDraft[Number(idxStr)];
  if (!item) return;
  if (field === 'aliases') {
    item.aliases = inp.value
      .split(/[,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    item[field] = inp.value;
  }
});

$('btnHold').addEventListener('click', async () => {
  await postJson('/api/action', {
    action: { type: 'hold', active: !(latest?.hold) },
  });
});

$('btnUndo').addEventListener('click', async () => {
  const res = await postJson('/api/action', { action: { type: 'undo' } });
  const reply = lang === 'zh' ? res.replyZh : res.replyEn;
  if (reply) speakReply(reply);
});

$('btnLang').addEventListener('click', () => {
  lang = lang === 'zh' ? 'en' : 'zh';
  updateStaticLanguage();
});

$('chkMonitor').addEventListener('change', (e) => {
  void postJson('/api/settings', { monitorEnabled: e.target.checked });
});

$('scenarioButtons').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-scenario]');
  if (!btn) return;
  void postJson('/api/scenario', { scenario: btn.dataset.scenario });
});

$('alertsList').addEventListener('click', async (e) => {
  const accept = e.target.closest('button[data-accept]');
  if (accept) {
    const res = await postJson('/api/alert/accept', { id: accept.dataset.accept });
    const reply = lang === 'zh' ? res.replyZh : res.replyEn;
    if (reply) speakReply(reply);
    return;
  }
  const dismiss = e.target.closest('button[data-dismiss]');
  if (dismiss) {
    await postJson('/api/alert/dismiss', { id: dismiss.dataset.dismiss });
  }
});

$('channelGrid').addEventListener('click', async (e) => {
  const muteBtn = e.target.closest('button[data-mute]');
  if (muteBtn && latest) {
    const ch = latest.channels.find((c) => c.key === muteBtn.dataset.mute);
    if (!ch) return;
    const muted = muteBtn.dataset.next === 'true';
    await postJson('/api/action', {
      action: {
        type: 'mute',
        ids: ch.ids,
        muted,
        labelEn: `${muted ? 'Mute' : 'Unmute'} ${ch.labelEn}`,
        labelZh: `${muted ? '靜音' : '取消靜音'}：${ch.labelZh}`,
      },
    });
    return;
  }
  const nudgeBtn = e.target.closest('button[data-nudge]');
  if (nudgeBtn && latest) {
    const ch = latest.channels.find((c) => c.key === nudgeBtn.dataset.nudge);
    if (!ch) return;
    const deltaDb = Number(nudgeBtn.dataset.delta);
    await postJson('/api/action', {
      action: {
        type: 'nudge_fader',
        ids: ch.ids,
        deltaDb,
        labelEn: `${ch.labelEn} ${deltaDb > 0 ? '+' : ''}${deltaDb} dB`,
        labelZh: `${ch.labelZh} ${deltaDb > 0 ? '+' : ''}${deltaDb} dB`,
      },
    });
  }
});

$('btnConnectTcp').addEventListener('click', async () => {
  const host = $('quHostInput').value.trim();
  const res = await postJson('/api/connect', { mode: 'tcp', host });
  if (!res.ok) alert(res.error || 'Failed to connect to Qu-24');
});

$('btnConnectSim').addEventListener('click', async () => {
  await postJson('/api/connect', { mode: 'simulator' });
});

$('btnEnableLive').addEventListener('click', async () => {
  const res = await postJson('/api/live/enable');
  if (!res.ok) alert(res.error || 'Cannot enable live control yet');
});

$('btnExportLog').addEventListener('click', async () => {
  const note = window.prompt(
    lang === 'zh'
      ? '輸入本次教會測試備註（可留白，例如：MacBook 連 Qu-24 CH1 靜音測試成功）：'
      : 'Optional test note (e.g. MacBook Qu-24 CH1 mute test):',
    '',
  );
  if (note === null) return;
  const res = await postJson('/api/diagnostics/export', { note });
  if (!res.ok) {
    alert(res.error || 'Export failed');
    return;
  }
  alert(
    lang === 'zh'
      ? `已儲存診斷報告到：\n${res.relativePath}\n\n在 MacBook 終端機執行 git add logs/reports/ && git commit && git push 即可回傳分析！`
      : `Saved diagnostic report to:\n${res.relativePath}\n\nRun git add logs/reports/ && git commit && git push to send it back for analysis.`,
  );
});

// QLC+ Lighting Hub events
$('lightSceneGrid').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-light-scene]');
  if (!btn) return;
  const res = await postJson('/api/lighting/scene', {
    sceneKey: btn.dataset.lightScene,
  });
  if (!res.ok && res.replyZh) alert(lang === 'zh' ? res.replyZh : res.replyEn);
});

$('btnUndoLight').addEventListener('click', async () => {
  await postJson('/api/lighting/undo');
});

$('chkLinkLight').addEventListener('change', (e) => {
  void postJson('/api/lighting/link', { enabled: e.target.checked });
});

$('btnCueWorship').addEventListener('click', () => {
  void postJson('/api/action', {
    action: {
      type: 'scene_cue',
      cue: 'worship',
      labelEn: 'Worship mode (Band ON, Pastor MUTED)',
      labelZh: '敬拜模式（開敬拜團、靜音牧師）',
    },
  });
});

$('btnCueSermon').addEventListener('click', () => {
  void postJson('/api/action', {
    action: {
      type: 'scene_cue',
      cue: 'sermon',
      labelEn: 'Sermon mode (Pastor ON, Band MUTED)',
      labelZh: '講道模式（開牧師、靜音敬拜團）',
    },
  });
});

$('btnConnectQlc').addEventListener('click', async () => {
  const host = $('qlcHostInput').value.trim();
  const port = Number($('qlcPortInput').value.trim() || 9999);
  const res = await postJson('/api/lighting/connect', { mode: 'qlc', host, port });
  if (!res.ok) alert(res.error || 'Could not connect to QLC+');
});

$('btnConnectQlcSim').addEventListener('click', () => {
  void postJson('/api/lighting/connect', { mode: 'simulator' });
});

$('btnEditLightingInline').addEventListener('click', openLightingEditor);
$('btnCloseLightModal').addEventListener('click', closeLightingEditor);
$('btnCancelLightModal').addEventListener('click', closeLightingEditor);
$('btnSaveLighting').addEventListener('click', saveLightingEditor);
$('btnResetLighting').addEventListener('click', async () => {
  await postJson('/api/lighting/reset');
  setTimeout(openLightingEditor, 120);
});

$('lightPresetButtons').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-add-light-preset]');
  if (!btn) return;
  const p = LIGHT_PRESETS[Number(btn.dataset.addLightPreset)];
  if (!p) return;
  const nextId = lightDraft.length;
  lightDraft.push({
    key: '',
    labelZh: p.labelZh,
    labelEn: p.labelEn,
    color: p.color,
    qlcFunctionId: nextId,
    linkedCue: p.linkedCue,
    aliases: [...p.aliases],
  });
  renderLightEditor();
  $('lightEditorList').scrollTop = $('lightEditorList').scrollHeight;
});

$('lightEditorList').addEventListener('click', (e) => {
  const del = e.target.closest('button[data-del-light]');
  if (del) {
    lightDraft.splice(Number(del.dataset.delLight), 1);
    renderLightEditor();
    return;
  }
  const cue = e.target.closest('button[data-light-cue]');
  if (cue) {
    const [idx, val] = cue.dataset.lightCue.split(':');
    lightDraft[Number(idx)].linkedCue = val;
    renderLightEditor();
    return;
  }
  const swatch = e.target.closest('button[data-light-color]');
  if (swatch) {
    const [idx, color] = swatch.dataset.lightColor.split(':');
    lightDraft[Number(idx)].color = color;
    renderLightEditor();
  }
});

$('lightEditorList').addEventListener('change', (e) => {
  const sel = e.target.closest('select[data-light-fn]');
  if (sel) {
    lightDraft[Number(sel.dataset.lightFn)].qlcFunctionId = Number(sel.value);
  }
});

$('lightEditorList').addEventListener('input', (e) => {
  const inp = e.target.closest('input[data-light-field]');
  if (!inp) return;
  const [idx, field] = inp.dataset.lightField.split(':');
  const item = lightDraft[Number(idx)];
  if (!item) return;
  if (field === 'aliases') {
    item.aliases = inp.value
      .split(/[,，、]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    item[field] = inp.value;
  }
});

// Hub Tabs
$('tabBtnSound').addEventListener('click', () => switchTab('sound'));
$('tabBtnLighting').addEventListener('click', () => switchTab('lighting'));
$('btnJumpLightingTab').addEventListener('click', () => switchTab('lighting'));

// Floor Plan Group Selection
document.querySelectorAll('button[data-select-group]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const grp = btn.dataset.selectGroup;
    const fixtures = latest?.lighting?.fixtures || [];
    if (grp === 'none') {
      selectedFixtureIds.clear();
    } else if (grp === 'all') {
      selectedFixtureIds = new Set(fixtures.map((f) => f.id));
    } else {
      selectedFixtureIds = new Set(
        fixtures.filter((f) => f.type === grp).map((f) => f.id),
      );
    }
    renderFloorPlan(fixtures);
    renderFixtureInspector(fixtures);
  });
});

$('btnResetFixtures').addEventListener('click', async () => {
  await postJson('/api/lighting/fixtures/reset');
});

$('chkDragLayout').addEventListener('change', (e) => {
  if (e.target.checked) {
    $('chkAimOnStage').checked = false;
    $('stageFloorPlan').classList.remove('aim-mode');
  }
  $('stageFloorPlan').classList.toggle('drag-mode', e.target.checked);
});

$('chkAimOnStage').addEventListener('change', (e) => {
  if (e.target.checked) {
    $('chkDragLayout').checked = false;
    $('stageFloorPlan').classList.remove('drag-mode');
    // Auto-select all 4 Moving Heads if none are currently selected
    const fixtures = latest?.lighting?.fixtures || [];
    const hasMoverSelected = fixtures.some(
      (f) => f.type === 'moving_head' && selectedFixtureIds.has(f.id),
    );
    if (!hasMoverSelected) {
      selectedFixtureIds = new Set(
        fixtures.filter((f) => f.type === 'moving_head').map((f) => f.id),
      );
      renderFloorPlan(fixtures);
      renderFixtureInspector(fixtures);
    }
  } else {
    $('aimTargetDot').hidden = true;
  }
  $('stageFloorPlan').classList.toggle('aim-mode', e.target.checked);
});

// Floor Plan click-to-select, click-to-aim movers, & smooth snap-to-grid drag
$('stageFloorPlan').addEventListener('pointerdown', (e) => {
  if ($('chkAimOnStage').checked) {
    const rect = $('stageFloorPlan').getBoundingClientRect();
    const x = Math.max(4, Math.min(96, ((e.clientX - rect.left) / rect.width) * 100));
    const y = Math.max(6, Math.min(94, ((e.clientY - rect.top) / rect.height) * 100));
    const dot = $('aimTargetDot');
    dot.hidden = false;
    dot.style.left = `${x.toFixed(1)}%`;
    dot.style.top = `${y.toFixed(1)}%`;
    const ids = [...selectedFixtureIds];
    void postJson('/api/lighting/fixtures/aim', { ids, x, y });
    return;
  }
  const node = e.target.closest('.fx-node');
  if (!node) return;
  const fxId = node.dataset.fxId;
  if ($('chkDragLayout').checked) {
    e.preventDefault();
    draggingFixtureId = fxId;
    node.classList.add('dragging');
    try {
      node.setPointerCapture(e.pointerId);
    } catch {}
    const rect = $('stageFloorPlan').getBoundingClientRect();
    const x = snapGridX(((e.clientX - rect.left) / rect.width) * 100);
    const y = snapGridY(((e.clientY - rect.top) / rect.height) * 100);
    dragPos = { id: fxId, x, y };
    $('snapGuideX').style.display = 'block';
    $('snapGuideY').style.display = 'block';
    $('snapGuideX').style.left = `${x}%`;
    $('snapGuideY').style.top = `${y}%`;
    return;
  }
  if (e.shiftKey || e.ctrlKey || e.metaKey) {
    if (selectedFixtureIds.has(fxId)) selectedFixtureIds.delete(fxId);
    else selectedFixtureIds.add(fxId);
  } else {
    selectedFixtureIds = new Set([fxId]);
  }
  const fixtures = latest?.lighting?.fixtures || [];
  renderFloorPlan(fixtures);
  renderFixtureInspector(fixtures);
});

window.addEventListener('pointermove', (e) => {
  if (draggingFixtureId) {
    const rect = $('stageFloorPlan').getBoundingClientRect();
    const x = snapGridX(((e.clientX - rect.left) / rect.width) * 100);
    const y = snapGridY(((e.clientY - rect.top) / rect.height) * 100);
    dragPos = { id: draggingFixtureId, x, y };
    const node = $('floorPlanFixtures').querySelector(`[data-fx-id="${draggingFixtureId}"]`);
    if (node) {
      node.style.left = `${x}%`;
      node.style.top = `${y}%`;
    }
    $('snapGuideX').style.left = `${x}%`;
    $('snapGuideY').style.top = `${y}%`;
    return;
  }
  if (xyDragging) {
    const pad = $('moverXyPad');
    if (!pad) return;
    const rect = pad.getBoundingClientRect();
    const pan = Math.max(0, Math.min(255, Math.round(((e.clientX - rect.left) / rect.width) * 255)));
    const tilt = Math.max(0, Math.min(255, Math.round(((e.clientY - rect.top) / rect.height) * 255)));
    sendSelectedFixtureValues({ pan, tilt });
  }
});

window.addEventListener('pointerup', () => {
  if (draggingFixtureId) {
    const drop = dragPos;
    const id = draggingFixtureId;
    draggingFixtureId = null;
    dragPos = null;
    $('snapGuideX').style.display = 'none';
    $('snapGuideY').style.display = 'none';
    if (drop) {
      // Optimistically update local fixture state so it never jumps back before server echoes
      const localFx = latest?.lighting?.fixtures?.find((f) => f.id === id);
      if (localFx) {
        localFx.x = drop.x;
        localFx.y = drop.y;
      }
      renderFloorPlan(latest?.lighting?.fixtures || []);
      void apiRequest('/api/lighting/fixtures/config', 'PUT', {
        id,
        patch: { x: drop.x, y: drop.y },
      });
    }
  }
  xyDragging = false;
});

// Fixture Inspector interactions
$('inspectorBody').addEventListener('input', (e) => {
  const slider = e.target.closest('input[data-fx-slider]');
  if (!slider) return;
  const key = slider.dataset.fxSlider;
  sendSelectedFixtureValues({ [key]: Number(slider.value) });
});

$('inspectorBody').addEventListener('pointerdown', (e) => {
  const pad = e.target.closest('#moverXyPad');
  if (!pad) return;
  xyDragging = true;
  const rect = pad.getBoundingClientRect();
  const pan = Math.max(0, Math.min(255, Math.round(((e.clientX - rect.left) / rect.width) * 255)));
  const tilt = Math.max(0, Math.min(255, Math.round(((e.clientY - rect.top) / rect.height) * 255)));
  sendSelectedFixtureValues({ pan, tilt });
});

$('inspectorBody').addEventListener('click', async (e) => {
  const dimBtn = e.target.closest('button[data-fx-dim]');
  if (dimBtn) {
    sendSelectedFixtureValues({ dimmer: Number(dimBtn.dataset.fxDim) });
    return;
  }
  const zoomBtn = e.target.closest('button[data-fx-zoom]');
  if (zoomBtn) {
    sendSelectedFixtureValues({ zoom: Number(zoomBtn.dataset.fxZoom) });
    return;
  }
  const colorBtn = e.target.closest('button[data-fx-color]');
  if (colorBtn) {
    const p = FIXTURE_COLOR_PRESETS[Number(colorBtn.dataset.fxColor)];
    if (p) sendSelectedFixtureValues({ r: p.r, g: p.g, b: p.b, w: p.w });
    return;
  }
  const xyBtn = e.target.closest('button[data-xy-preset]');
  if (xyBtn) {
    const [pan, tilt] = xyBtn.dataset.xyPreset.split(',').map(Number);
    sendSelectedFixtureValues({ pan, tilt });
    return;
  }
  if (e.target.closest('#btnSaveFixtureDmx')) {
    const id = [...selectedFixtureIds][0];
    if (!id) return;
    const numOrUndef = (elId) => {
      const el = $(elId);
      if (!el || el.value === '') return undefined;
      return Number(el.value);
    };
    const res = await apiRequest('/api/lighting/fixtures/config', 'PUT', {
      id,
      patch: {
        dmxStart: Number($('dmxStartInp').value),
        offsets: {
          dimmer: numOrUndef('dmxOffDim'),
          r: numOrUndef('dmxOffR'),
          g: numOrUndef('dmxOffG'),
          b: numOrUndef('dmxOffB'),
          w: numOrUndef('dmxOffW'),
          pan: numOrUndef('dmxOffPan'),
          tilt: numOrUndef('dmxOffTilt'),
          zoom: numOrUndef('dmxOffZoom'),
        },
      },
    });
    if (!res.ok) alert(res.error || 'Failed to save DMX patch');
  }
});

// Live SSE stream
const es = new EventSource('/api/events');
es.onmessage = (event) => {
  try {
    render(JSON.parse(event.data));
  } catch {}
};
