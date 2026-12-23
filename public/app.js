let lang = 'zh'; // 'zh' | 'en'
let latest = null;
let wakeListening = false;
let recognition = null;
let lastRenderedMsgId = null;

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

  // Channels
  $('channelGrid').innerHTML = snap.channels
    .map((ch) => {
      const label = lang === 'zh' ? ch.labelZh : ch.labelEn;
      const dbText = ch.db === null ? '--' : `${ch.db.toFixed(1)} dB`;
      const pct = meterPercent(ch.meterDb);
      return `
        <div class="ch-strip ${ch.muted ? 'muted' : ''}">
          <div>
            <div class="ch-name">${escapeHtml(label)}</div>
            <div class="ch-ids">${escapeHtml(ch.ids.join(' + ').toUpperCase())}</div>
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

// Channel Patch & Alias Editor Modal
function addEditorRow(ch = { key: '', labelZh: '', labelEn: '', ids: [], group: 'instruments', aliases: [] }) {
  const tr = document.createElement('tr');
  tr.dataset.key = ch.key || '';
  const idsText = Array.isArray(ch.ids) ? ch.ids.join(', ') : '';
  const aliasesText = Array.isArray(ch.aliases) ? ch.aliases.join(', ') : '';
  tr.innerHTML = `
    <td><input type="text" class="ed-zh" value="${escapeHtml(ch.labelZh || '')}" placeholder="例：林牧師" /></td>
    <td><input type="text" class="ed-en" value="${escapeHtml(ch.labelEn || '')}" placeholder="e.g. Pastor Lin" /></td>
    <td><input type="text" class="ed-ids" value="${escapeHtml(idsText)}" placeholder="ch1 或 9, 10" /></td>
    <td>
      <select class="ed-group">
        <option value="speech" ${ch.group === 'speech' ? 'selected' : ''}>speech (講員)</option>
        <option value="vocals" ${ch.group === 'vocals' ? 'selected' : ''}>vocals (人聲)</option>
        <option value="instruments" ${ch.group === 'instruments' ? 'selected' : ''}>instruments (樂器)</option>
      </select>
    </td>
    <td><input type="text" class="ed-aliases" value="${escapeHtml(aliasesText)}" placeholder="牧師, 講台, pastor" /></td>
    <td><button type="button" class="btn btn-ghost btn-sm ed-del" title="Delete">🗑️</button></td>
  `;
  tr.querySelector('.ed-del').addEventListener('click', () => tr.remove());
  $('channelEditorBody').appendChild(tr);
}

function openChannelEditor() {
  $('channelEditorError').hidden = true;
  $('channelEditorBody').innerHTML = '';
  const list = latest?.channelConfig || [];
  for (const ch of list) addEditorRow(ch);
  $('channelModal').hidden = false;
}

function closeChannelEditor() {
  $('channelModal').hidden = true;
}

async function saveChannelEditor() {
  const rows = [...$('channelEditorBody').querySelectorAll('tr')];
  const channels = rows.map((tr) => ({
    key: tr.dataset.key || '',
    labelZh: tr.querySelector('.ed-zh').value,
    labelEn: tr.querySelector('.ed-en').value,
    ids: tr.querySelector('.ed-ids').value,
    group: tr.querySelector('.ed-group').value,
    aliases: tr.querySelector('.ed-aliases').value,
  }));

  const res = await apiRequest('/api/channels', 'PUT', { channels });
  if (!res.ok) {
    const errEl = $('channelEditorError');
    errEl.textContent = res.error || 'Invalid channel configuration';
    errEl.hidden = false;
    return;
  }
  closeChannelEditor();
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

$('btnOpenChannels').addEventListener('click', openChannelEditor);
$('btnEditChannelsInline').addEventListener('click', openChannelEditor);
$('btnCloseModal').addEventListener('click', closeChannelEditor);
$('btnCancelModal').addEventListener('click', closeChannelEditor);
$('btnAddChannelRow').addEventListener('click', () => addEditorRow());
$('btnSaveChannels').addEventListener('click', saveChannelEditor);
$('btnResetChannels').addEventListener('click', async () => {
  await postJson('/api/channels/reset');
  setTimeout(openChannelEditor, 120);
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

// Live SSE stream
const es = new EventSource('/api/events');
es.onmessage = (event) => {
  try {
    render(JSON.parse(event.data));
  } catch {}
};
