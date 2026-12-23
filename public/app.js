let lang = 'zh'; // 'zh' | 'en'
let latest = null;
let wakeListening = false;
let recognition = null;

const $ = (id) => document.getElementById(id);

async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

function speakReply(text) {
  if (!$('chkTts').checked || !text || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = lang === 'zh' ? 'zh-TW' : 'en-US';
  utter.rate = 1.08;
  window.speechSynthesis.speak(utter);
}

function showCommandReply(heard, res) {
  $('heardText').textContent =
    lang === 'zh' ? `收到：「${heard}」` : `Heard: "${heard}"`;
  const reply = lang === 'zh' ? res.replyZh : res.replyEn;
  const el = $('replyText');
  el.textContent = reply || '';
  el.className = `transcript-reply${res.blocked ? ' blocked' : ''}`;
  if (reply) speakReply(reply);
}

async function sendVoiceText(transcript, requireWakeWord = false) {
  const res = await postJson('/api/voice', { transcript, requireWakeWord });
  if (res.triggered || !requireWakeWord) {
    showCommandReply(transcript, res);
  }
}

function meterPercent(db) {
  // Map -60..0 dB to 0..100%
  return Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
}

function render(snap) {
  latest = snap;

  // Header & status dot
  const dot = $('statusDot');
  dot.className = 'brand-dot';
  if (snap.qu.phase === 'readonly') dot.classList.add('readonly');
  if (snap.qu.phase === 'error' || snap.qu.phase === 'disconnected')
    dot.classList.add('error');

  $('connectionMsg').textContent = `${
    snap.qu.transportKind === 'simulator' ? 'Simulator' : 'Qu-24 TCP'
  } · ${snap.qu.message}`;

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

  // Enable live button for real TCP readonly mode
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
          ? `<button class="btn btn-primary btn-sm" data-accept="${a.id}">${
              lang === 'zh'
                ? a.proposedAction.labelZh
                : a.proposedAction.labelEn
            }</button>`
          : '';
        return `
          <div class="alert-card ${a.severity}">
            <div class="alert-title">${title}</div>
            <div class="alert-detail">${detail}</div>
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
            <div class="ch-name">${label}</div>
            <div class="ch-ids">${ch.ids.join(' + ').toUpperCase()}</div>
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
            }" data-mute="${ch.key}" data-next="${!ch.muted}">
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
            <button class="btn btn-sm" data-nudge="${ch.key}" data-delta="-2">-2 dB</button>
            <button class="btn btn-sm" data-nudge="${ch.key}" data-delta="2">+2 dB</button>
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
          <div>${text}</div>
        </li>
      `;
    })
    .join('');
}

function updateStaticLanguage() {
  for (const el of document.querySelectorAll('[data-zh]')) {
    el.textContent = lang === 'zh' ? el.dataset.zh : el.dataset.en;
  }
  const wake = latest?.wakeWord || '音控小哥';
  $('wakeListenLabel').textContent = wakeListening
    ? lang === 'zh'
      ? `監聽中… 說「${wake} + 指令」`
      : `Listening… say "${wake}"`
    : lang === 'zh'
      ? `開啟「${wake}」常駐監聽`
      : `Start "${wake}" Wake-Word Mode`;
  if (latest) render(latest);
}

// Web Speech API (Chrome / Edge / Safari)
function getSpeechRecognition() {
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

function startContinuousWakeListen() {
  const SR = getSpeechRecognition();
  if (!SR) {
    alert('This browser does not support Web Speech API. Use Chrome/Edge or the text command bar.');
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
      if (transcript) void sendVoiceText(transcript, true);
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
    if (transcript) void sendVoiceText(transcript, false);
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
  // Strip wake word if included, or execute directly when typed
  const wake = latest?.wakeWord || '音控小哥';
  const hasWake = text.includes(wake);
  await sendVoiceText(text, hasWake);
});

document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    void sendVoiceText(chip.dataset.cmd, true);
  });
});

$('btnHold').addEventListener('click', async () => {
  await postJson('/api/action', {
    action: { type: 'hold', active: !(latest?.hold) },
  });
});

$('btnUndo').addEventListener('click', async () => {
  const res = await postJson('/api/action', { action: { type: 'undo' } });
  showCommandReply('Undo', res);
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
    showCommandReply('Monitor suggestion', res);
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
