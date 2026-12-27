/* Veno 语音输入前端组件（老板端 4.0 · 豆包同款 0 等待秒发版）
 * - 纯浏览器端 16kHz 16-bit Mono WAV 实时采集编码（兼容 iOS PWA / Safari / Chrome / Android / 桌面端）
 * - 默认松手 / 点 ↑ / 按回车 0 毫秒直接发出去（气泡秒上屏 + 后台转字无缝触发 Veno 回答）
 * - 保留逃生口：长按左滑「转文字编辑」或免提态点「转字」落入输入框修改；上滑或按 Esc 取消
 */
(function (global) {
  'use strict';

  var MAX_DURATION_MS = 60000;
  var WARN_DURATION_MS = 50000;
  var MIN_DURATION_MS = 550;
  var HOLD_THRESHOLD_MS = 360;
  var SLIDE_CANCEL_PX = 46;
  var SLIDE_EDIT_PX = 56;
  var TARGET_SAMPLE_RATE = 16000;
  var WAVE_BARS = 16;

  var SVG_MIC = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"></rect><path d="M5 11a7 7 0 0 0 14 0"></path><line x1="12" y1="18" x2="12" y2="21"></line><line x1="9" y1="21" x2="15" y2="21"></line></svg>';
  var SVG_CLOSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="6" y1="6" x2="18" y2="18"></line><line x1="18" y1="6" x2="6" y2="18"></line></svg>';
  var SVG_SEND = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="19" x2="12" y2="5"></line><polyline points="6 11 12 5 18 11"></polyline></svg>';

  var STYLE_ID = 'tos-veno-voice-style';
  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      '.vv-mic-btn{width:36px;height:36px;border-radius:9999px;border:0;background:transparent;color:#626777;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;cursor:pointer;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;transition:background-color .16s ease,color .16s ease,transform .12s ease,opacity .16s ease}',
      '.vv-mic-btn:hover{background:rgba(26,34,56,.06);color:#1a2238}',
      '.vv-mic-btn:active{transform:scale(.92)}',
      '.vv-mic-btn[disabled]{opacity:.38;cursor:not-allowed;pointer-events:none}',
      '.is-voice-active{padding-left:6px !important;padding-right:6px !important;align-items:center !important}',
      '.is-voice-active > :not(.vv-bar){display:none !important}',
      '.vv-bar{display:flex;align-items:center;gap:8px;width:100%;min-height:36px;user-select:none;-webkit-user-select:none;touch-action:none}',
      '.vv-btn-cancel{width:34px;height:34px;border-radius:9999px;border:0;background:#f2efe8;color:#626777;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;cursor:pointer;transition:background-color .15s,color .15s,transform .12s}',
      '.vv-btn-cancel:active{transform:scale(.92)}',
      '.vv-bar.is-slide-cancel .vv-btn-cancel{background:#d9483b;color:#fff}',
      '.vv-mid{flex:1;min-width:0;display:flex;align-items:center;gap:8px;padding:0 2px}',
      '.vv-dot{width:8px;height:8px;border-radius:9999px;background:#d9483b;flex-shrink:0;animation:vvPulse 1.15s ease-in-out infinite}',
      '.vv-bar.is-warn .vv-dot,.vv-bar.is-slide-edit .vv-dot{background:#b4691e}',
      '.vv-wave{display:flex;align-items:center;gap:2.5px;height:22px;flex-shrink:0}',
      '.vv-wave i{display:block;width:2.5px;height:4px;border-radius:9999px;background:#a8874a;transition:height .08s ease,background-color .15s ease}',
      '.vv-bar.is-slide-cancel .vv-wave i{background:#d9483b}',
      '.vv-bar.is-slide-edit .vv-wave i{background:#b4691e}',
      '.vv-meta{min-width:0;display:flex;align-items:baseline;gap:6px;flex:1;overflow:hidden}',
      '.vv-timer{font-size:12.5px;font-weight:600;color:#1a2238;font-variant-numeric:tabular-nums;flex-shrink:0}',
      '.vv-bar.is-warn .vv-timer{color:#b4691e}',
      '.vv-hint{font-size:12px;color:#626777;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.vv-bar.is-slide-cancel .vv-hint{color:#d9483b;font-weight:600}',
      '.vv-bar.is-slide-edit .vv-hint{color:#8a6b32;font-weight:600}',
      '.vv-actions{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}',
      '.vv-btn-edit{height:34px;padding:0 10px;border-radius:9999px;border:0;background:rgba(26,34,56,.065);color:#4b5263;font-size:12px;font-weight:600;display:inline-flex;align-items:center;gap:3px;cursor:pointer;flex-shrink:0;transition:background-color .15s,color .15s,transform .12s}',
      '.vv-btn-edit:hover{background:rgba(26,34,56,.11);color:#1a2238}',
      '.vv-btn-edit:active{transform:scale(.94)}',
      '.vv-bar.is-slide-edit .vv-btn-edit{background:rgba(168,135,74,.24);color:#8a6b32}',
      '.vv-btn-send-main{width:34px;height:34px;border-radius:9999px;border:0;background:#1a2238;color:#fcfbf8;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;box-shadow:0 4px 12px -3px rgba(26,34,56,.34);transition:transform .12s,opacity .15s}',
      '.vv-btn-send-main:active{transform:scale(.92)}',
      '.vv-spin{width:16px;height:16px;border-radius:9999px;border:2px solid rgba(168,135,74,.25);border-top-color:#a8874a;flex-shrink:0;animation:vvSpin .75s linear infinite}',
      '.vv-pending-pill{display:inline-flex;align-items:center;gap:7px;opacity:.92;animation:vvSoftPulse 1.4s ease-in-out infinite}',
      '.vv-pending-pill .vv-dot{width:7px;height:7px;background:#d1b274}',
      '@keyframes vvPulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.4;transform:scale(.82)}}',
      '@keyframes vvSoftPulse{0%,100%{opacity:.95}50%{opacity:.62}}',
      '@keyframes vvSpin{to{transform:rotate(360deg)}}',
      '@media (max-width:370px){.vv-hint{display:none}.vv-wave{gap:2px}}',
    ].join('\n');
    document.head.appendChild(style);
  }

  function formatTimer(ms) {
    var sec = Math.max(0, Math.floor(ms / 1000));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' + s : String(s));
  }

  function uint8ToBase64(bytes) {
    var chunks = [];
    var step = 0x8000;
    for (var i = 0; i < bytes.length; i += step) {
      var sub = bytes.subarray(i, Math.min(i + step, bytes.length));
      chunks.push(String.fromCharCode.apply(null, sub));
    }
    return btoa(chunks.join(''));
  }

  function joinTranscriptWithDraft(before, transcript, after) {
    var b = String(before || '');
    var a = String(after || '');
    var clean = String(transcript || '').trim();
    if (!clean) return (b + a).trim();
    var padBefore = (b && /[A-Za-z0-9]$/.test(b) && /^[A-Za-z0-9]/.test(clean)) ? ' ' : '';
    var padAfter = (a && /[A-Za-z0-9]$/.test(clean) && /^[A-Za-z0-9]/.test(a)) ? ' ' : '';
    return (b + padBefore + clean + padAfter + a).trim();
  }

  function extractDraftParts(textareaEl, savedStart, savedEnd) {
    var raw = String((textareaEl && textareaEl.value) || '');
    var start = (typeof savedStart === 'number' && savedStart >= 0 && savedStart <= raw.length) ? savedStart : raw.length;
    var end = (typeof savedEnd === 'number' && savedEnd >= start && savedEnd <= raw.length) ? savedEnd : start;
    return {
      rawDraft: raw,
      before: raw.slice(0, start),
      after: raw.slice(end),
    };
  }

  function encodeWav16k(pcmChunks, inputSampleRate) {
    var totalLen = 0;
    for (var i = 0; i < pcmChunks.length; i += 1) totalLen += pcmChunks[i].length;
    if (!totalLen) return null;

    var merged = new Float32Array(totalLen);
    var offset = 0;
    var peakAbs = 0;
    for (var j = 0; j < pcmChunks.length; j += 1) {
      var c = pcmChunks[j];
      merged.set(c, offset);
      offset += c.length;
      for (var k = 0; k < c.length; k += 1) {
        var a = Math.abs(c[k]);
        if (a > peakAbs) peakAbs = a;
      }
    }

    var outRate = inputSampleRate > TARGET_SAMPLE_RATE ? TARGET_SAMPLE_RATE : Math.round(inputSampleRate || TARGET_SAMPLE_RATE);
    var samples;
    if (inputSampleRate > outRate) {
      var ratio = inputSampleRate / outRate;
      var newLen = Math.max(1, Math.round(merged.length / ratio));
      samples = new Float32Array(newLen);
      var pos = 0;
      for (var n = 0; n < newLen; n += 1) {
        var nextPos = Math.min(merged.length, Math.round((n + 1) * ratio));
        var sum = 0;
        var count = 0;
        for (var idx = pos; idx < nextPos; idx += 1) {
          sum += merged[idx];
          count += 1;
        }
        samples[n] = count > 0 ? sum / count : 0;
        pos = nextPos;
      }
    } else {
      samples = merged;
    }

    var gain = (peakAbs > 0.015 && peakAbs < 0.35) ? Math.min(6, 0.78 / peakAbs) : 1;

    var dataBytes = samples.length * 2;
    var buffer = new ArrayBuffer(44 + dataBytes);
    var view = new DataView(buffer);
    function writeStr(off, str) {
      for (var s = 0; s < str.length; s += 1) view.setUint8(off + s, str.charCodeAt(s));
    }
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, outRate, true);
    view.setUint32(28, outRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);

    var pcmOff = 44;
    for (var p = 0; p < samples.length; p += 1) {
      var v = samples[p] * gain;
      if (v > 1) v = 1;
      else if (v < -1) v = -1;
      view.setInt16(pcmOff, v < 0 ? v * 0x8000 : v * 0x7FFF, true);
      pcmOff += 2;
    }

    return {
      audioBase64: uint8ToBase64(new Uint8Array(buffer)),
      format: 'wav',
      durationMs: Math.round((samples.length / outRate) * 1000),
      peakAbs: peakAbs,
    };
  }

  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var str = String(reader.result || '');
        var idx = str.indexOf(',');
        resolve(idx >= 0 ? str.slice(idx + 1) : str);
      };
      reader.onerror = function () { reject(new Error('READ_BLOB_FAILED')); };
      reader.readAsDataURL(blob);
    });
  }

  function mountVenoVoice(opts) {
    ensureStyles();
    var shellEl = opts.shellEl;
    var textareaEl = opts.textareaEl;
    var micBtn = opts.micBtn;
    if (!shellEl || !textareaEl || !micBtn) {
      return { destroy: function () {}, cancel: function () {}, getState: function () { return 'idle'; } };
    }

    var isBusy = typeof opts.isBusy === 'function' ? opts.isBusy : function () { return false; };
    var getLang = typeof opts.getLang === 'function' ? opts.getLang : function () { return 'zh'; };
    var onToast = typeof opts.onToast === 'function' ? opts.onToast : function () {};
    var onDirectSend = typeof opts.onDirectSend === 'function' ? opts.onDirectSend : function () {};
    var onInstantSend = typeof opts.onInstantSend === 'function' ? opts.onInstantSend : null;
    var onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : function () {};
    var transcribe = opts.transcribe;

    function t(zh, en) {
      return getLang() === 'en' ? en : zh;
    }

    micBtn.classList.add('vv-mic-btn');
    micBtn.innerHTML = SVG_MIC;
    micBtn.setAttribute('title', t('语音直发（支持普/粤/英，按住松手即发）', 'Voice send (ZH / Cantonese / EN, hold & release to send)'));

    var state = 'idle'; // 'idle' | 'starting' | 'recording' | 'transcribing'
    var destroyed = false;
    var barEl = null;
    var waveEls = [];
    var timerEl = null;
    var hintEl = null;

    var stream = null;
    var audioCtx = null;
    var sourceNode = null;
    var processorNode = null;
    var gainNode = null;
    var workletUrl = null;
    var backupRecorder = null;
    var backupChunks = [];
    var pcmChunks = [];
    var inputSampleRate = 48000;
    var maxRms = 0;
    var peakAbs = 0;
    var waveHistory = new Array(WAVE_BARS).fill(0.12);
    var lastWavePaint = 0;
    var startedAt = 0;
    var tickTimer = null;
    var holdTimer = null;
    var abortCtrl = null;

    var pointerActive = false;
    var pointerId = null;
    var pointerStartX = 0;
    var pointerStartY = 0;
    var holdActivated = false;
    var slideAction = 'send'; // 'send' | 'cancel' | 'edit'
    var savedSelStart = null;
    var savedSelEnd = null;

    function setState(next) {
      if (state === next) return;
      state = next;
      try { onStateChange(next); } catch (e) {}
    }

    function clearPointerListeners() {
      pointerActive = false;
      pointerId = null;
      holdActivated = false;
      slideAction = 'send';
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('pointerup', onWindowPointerUp);
      window.removeEventListener('pointercancel', onWindowPointerUp);
    }

    function clearKeyboardListener() {
      window.removeEventListener('keydown', onRecordingKeyDown, true);
    }

    function releaseAudioHardware() {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
      try {
        if (backupRecorder && backupRecorder.state !== 'inactive') {
          backupRecorder.ondataavailable = null;
          backupRecorder.onstop = null;
          backupRecorder.stop();
        }
      } catch (e) {}
      backupRecorder = null;
      try { if (processorNode) { processorNode.onaudioprocess = null; processorNode.disconnect(); } } catch (e) {}
      try { if (sourceNode) sourceNode.disconnect(); } catch (e) {}
      try { if (gainNode) gainNode.disconnect(); } catch (e) {}
      processorNode = null;
      sourceNode = null;
      gainNode = null;
      if (stream) {
        try { stream.getTracks().forEach(function (tr) { tr.stop(); }); } catch (e) {}
        stream = null;
      }
      if (audioCtx) {
        try { audioCtx.close().catch(function () {}); } catch (e) {}
        audioCtx = null;
      }
      if (workletUrl) {
        try { URL.revokeObjectURL(workletUrl); } catch (e) {}
        workletUrl = null;
      }
    }

    function removeBar() {
      shellEl.classList.remove('is-voice-active');
      if (barEl && barEl.parentNode) barEl.parentNode.removeChild(barEl);
      barEl = null;
      waveEls = [];
      timerEl = null;
      hintEl = null;
    }

    function resetToIdle() {
      clearPointerListeners();
      clearKeyboardListener();
      releaseAudioHardware();
      if (abortCtrl) {
        try { abortCtrl.abort(); } catch (e) {}
        abortCtrl = null;
      }
      pcmChunks = [];
      backupChunks = [];
      removeBar();
      setState('idle');
    }

    function renderRecordingBar() {
      removeBar();
      barEl = document.createElement('div');
      barEl.className = 'vv-bar';
      barEl.setAttribute('data-no-i18n', '1');

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'vv-btn-cancel';
      cancelBtn.setAttribute('aria-label', t('取消录音', 'Cancel recording'));
      cancelBtn.innerHTML = SVG_CLOSE;
      cancelBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        resetToIdle();
      });

      var mid = document.createElement('div');
      mid.className = 'vv-mid';

      var dot = document.createElement('span');
      dot.className = 'vv-dot';

      var wave = document.createElement('span');
      wave.className = 'vv-wave';
      waveEls = [];
      for (var i = 0; i < WAVE_BARS; i += 1) {
        var bar = document.createElement('i');
        bar.style.height = '4px';
        wave.appendChild(bar);
        waveEls.push(bar);
      }

      var meta = document.createElement('span');
      meta.className = 'vv-meta';
      timerEl = document.createElement('span');
      timerEl.className = 'vv-timer';
      timerEl.textContent = '0:00';
      hintEl = document.createElement('span');
      hintEl.className = 'vv-hint';
      hintEl.textContent = t('点 ↑ 直接发 · 转字可编辑', 'Tap ↑ to send · Edit to review');
      meta.appendChild(timerEl);
      meta.appendChild(hintEl);

      mid.appendChild(dot);
      mid.appendChild(wave);
      mid.appendChild(meta);

      var actions = document.createElement('div');
      actions.className = 'vv-actions';

      var editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'vv-btn-edit';
      editBtn.setAttribute('aria-label', t('转为文字编辑', 'Transcribe to edit'));
      editBtn.textContent = t('转字', 'Edit');
      editBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        finishRecording('edit');
      });
      actions.appendChild(editBtn);

      if (!isBusy()) {
        var sendMainBtn = document.createElement('button');
        sendMainBtn.type = 'button';
        sendMainBtn.className = 'vv-btn-send-main';
        sendMainBtn.setAttribute('aria-label', t('直接发送', 'Send voice'));
        sendMainBtn.innerHTML = SVG_SEND;
        sendMainBtn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          finishRecording('send');
        });
        actions.appendChild(sendMainBtn);
      }

      barEl.appendChild(cancelBtn);
      barEl.appendChild(mid);
      barEl.appendChild(actions);

      shellEl.classList.add('is-voice-active');
      shellEl.appendChild(barEl);
    }

    function renderTranscribingBar() {
      removeBar();
      barEl = document.createElement('div');
      barEl.className = 'vv-bar';
      barEl.setAttribute('data-no-i18n', '1');

      var mid = document.createElement('div');
      mid.className = 'vv-mid';
      mid.style.paddingLeft = '10px';
      var spin = document.createElement('span');
      spin.className = 'vv-spin';
      var lbl = document.createElement('span');
      lbl.className = 'vv-hint';
      lbl.style.display = 'inline';
      lbl.style.color = '#1a2238';
      lbl.textContent = t('正在转文字…', 'Transcribing…');
      mid.appendChild(spin);
      mid.appendChild(lbl);

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'vv-btn-cancel';
      cancelBtn.setAttribute('aria-label', t('取消识别', 'Cancel'));
      cancelBtn.innerHTML = SVG_CLOSE;
      cancelBtn.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        resetToIdle();
      });

      barEl.appendChild(mid);
      barEl.appendChild(cancelBtn);
      shellEl.classList.add('is-voice-active');
      shellEl.appendChild(barEl);
    }

    function pushPcmFrame(frame) {
      if (state !== 'recording' || !frame || !frame.length) return;
      var copy = new Float32Array(frame.length);
      var sumSq = 0;
      for (var i = 0; i < frame.length; i += 1) {
        var s = frame[i];
        copy[i] = s;
        sumSq += s * s;
        var a = Math.abs(s);
        if (a > peakAbs) peakAbs = a;
      }
      pcmChunks.push(copy);
      var rms = Math.sqrt(sumSq / frame.length);
      if (rms > maxRms) maxRms = rms;

      var now = Date.now();
      if (now - lastWavePaint >= 55 && waveEls.length) {
        lastWavePaint = now;
        var norm = Math.min(1, Math.max(0.12, Math.pow(rms * 6.5, 0.72)));
        waveHistory.shift();
        waveHistory.push(norm);
        for (var b = 0; b < waveEls.length; b += 1) {
          var h = Math.round(4 + waveHistory[b] * 17);
          waveEls[b].style.height = h + 'px';
        }
      }
    }

    function insertTranscript(text) {
      var clean = String(text || '').trim();
      if (!clean) return;
      var parts = extractDraftParts(textareaEl, savedSelStart, savedSelEnd);
      var before = parts.before;
      var after = parts.after;
      var padBefore = (before && /[A-Za-z0-9]$/.test(before) && /^[A-Za-z0-9]/.test(clean)) ? ' ' : '';
      var padAfter = (after && /[A-Za-z0-9]$/.test(clean) && /^[A-Za-z0-9]/.test(after)) ? ' ' : '';
      textareaEl.value = before + padBefore + clean + padAfter + after;
      var caret = (before + padBefore + clean).length;
      try {
        textareaEl.setSelectionRange(caret, caret);
      } catch (e) {}
      textareaEl.dispatchEvent(new Event('input', { bubbles: true }));
    }

    function friendlyMicError(err) {
      var name = String((err && err.name) || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        return t('麦克风权限未开启，请在系统设置或浏览器地址栏允许访问', 'Microphone permission denied');
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return t('未检测到可用的麦克风设备', 'No microphone found');
      }
      if (name === 'NotReadableError' || name === 'TrackStartError') {
        return t('麦克风正被其他应用占用，请稍后重试', 'Microphone is busy');
      }
      return t('无法启动录音，请检查麦克风后重试', 'Could not start recording');
    }

    function onRecordingKeyDown(e) {
      if (state !== 'recording') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        resetToIdle();
      } else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        e.stopPropagation();
        finishRecording(!isBusy() ? 'send' : 'edit');
      }
    }

    function startRecording() {
      if (state !== 'idle' || destroyed) return;
      if (isBusy()) return;
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        clearPointerListeners();
        onToast(t('语音输入需要 HTTPS 安全连接（请使用线上域名或本机 localhost）', 'Voice input requires HTTPS'));
        return;
      }

      setState('starting');
      savedSelStart = textareaEl.selectionStart;
      savedSelEnd = textareaEl.selectionEnd;
      pcmChunks = [];
      backupChunks = [];
      maxRms = 0;
      peakAbs = 0;
      waveHistory = new Array(WAVE_BARS).fill(0.12);

      navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      }).then(function (mediaStream) {
        if (destroyed || state !== 'starting') {
          try { mediaStream.getTracks().forEach(function (tr) { tr.stop(); }); } catch (e) {}
          return;
        }
        stream = mediaStream;
        var AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) {
          throw new Error('AUDIO_CONTEXT_UNSUPPORTED');
        }
        audioCtx = new AudioCtx();
        inputSampleRate = audioCtx.sampleRate || 48000;
        var resumeP = audioCtx.state === 'suspended' ? audioCtx.resume() : Promise.resolve();

        return resumeP.then(function () {
          if (destroyed || state !== 'starting') return;
          sourceNode = audioCtx.createMediaStreamSource(stream);
          gainNode = audioCtx.createGain();
          gainNode.gain.value = 0;
          gainNode.connect(audioCtx.destination);

          var setupCapture;
          if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
            var procCode = 'class TosPcmProcessor extends AudioWorkletProcessor{process(inputs){const ch=inputs[0]&&inputs[0][0];if(ch&&ch.length)this.port.postMessage(ch.slice());return true;}}registerProcessor("tos-pcm-processor",TosPcmProcessor);';
            try {
              workletUrl = URL.createObjectURL(new Blob([procCode], { type: 'application/javascript' }));
              setupCapture = audioCtx.audioWorklet.addModule(workletUrl).then(function () {
                if (destroyed || state !== 'starting' || !audioCtx) return;
                processorNode = new AudioWorkletNode(audioCtx, 'tos-pcm-processor');
                processorNode.port.onmessage = function (ev) {
                  if (ev.data && ev.data.length) pushPcmFrame(ev.data);
                };
                sourceNode.connect(processorNode);
                processorNode.connect(gainNode);
              });
            } catch (e) {
              setupCapture = Promise.reject(e);
            }
          } else {
            setupCapture = Promise.reject(new Error('NO_WORKLET'));
          }

          return setupCapture.catch(function () {
            if (destroyed || state !== 'starting' || !audioCtx) return;
            processorNode = audioCtx.createScriptProcessor(2048, 1, 1);
            processorNode.onaudioprocess = function (ev) {
              var ch = ev.inputBuffer && ev.inputBuffer.getChannelData(0);
              if (ch && ch.length) pushPcmFrame(ch);
            };
            sourceNode.connect(processorNode);
            processorNode.connect(gainNode);
          });
        }).then(function () {
          if (destroyed || state !== 'starting') return;
          try {
            if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/mp4')) {
              backupRecorder = new MediaRecorder(stream, { mimeType: 'audio/mp4' });
              backupRecorder.ondataavailable = function (ev) {
                if (ev.data && ev.data.size > 0) backupChunks.push(ev.data);
              };
              backupRecorder.start(250);
            }
          } catch (e) {
            backupRecorder = null;
          }

          startedAt = Date.now();
          setState('recording');
          renderRecordingBar();
          window.addEventListener('keydown', onRecordingKeyDown, true);

          tickTimer = setInterval(function () {
            if (state !== 'recording') return;
            var elapsed = Date.now() - startedAt;
            if (timerEl) timerEl.textContent = formatTimer(elapsed);
            if (barEl && elapsed >= WARN_DURATION_MS) {
              barEl.classList.add('is-warn');
              if (hintEl && slideAction === 'send') {
                var left = Math.max(0, Math.ceil((MAX_DURATION_MS - elapsed) / 1000));
                hintEl.textContent = t('还剩 ' + left + ' 秒', left + 's left');
              }
            }
            if (elapsed >= MAX_DURATION_MS) {
              finishRecording(!isBusy() ? 'send' : 'edit');
            }
          }, 200);

          if (pointerActive) {
            holdTimer = setTimeout(function () {
              if (state === 'recording' && pointerActive) {
                holdActivated = true;
                if (hintEl && slideAction === 'send') {
                  hintEl.textContent = t('松手直接发送 · 上滑取消 · 左滑转字', 'Release to send · Up cancel · Left edit');
                }
              }
            }, HOLD_THRESHOLD_MS);
          }
        });
      }).catch(function (err) {
        resetToIdle();
        onToast(friendlyMicError(err));
      });
    }

    function dispatchCapturedAudio(audioPayload, mode) {
      if (mode === 'send' && onInstantSend && !isBusy()) {
        var draftParts = extractDraftParts(textareaEl, savedSelStart, savedSelEnd);
        removeBar();
        setState('idle');
        onInstantSend({
          audioBase64: audioPayload.audioBase64,
          format: audioPayload.format,
          durationMs: audioPayload.durationMs,
          draftBefore: draftParts.before,
          draftAfter: draftParts.after,
          rawDraft: draftParts.rawDraft,
        });
        return;
      }
      runTranscription(audioPayload, mode === 'send');
    }

    function finishRecording(mode) {
      if (state !== 'recording') return;
      var targetMode = mode === 'edit' ? 'edit' : 'send';
      clearPointerListeners();
      clearKeyboardListener();
      var elapsedMs = Date.now() - startedAt;
      var capturedChunks = pcmChunks.slice();
      var capturedRate = inputSampleRate;
      var capturedMaxRms = maxRms;
      var capturedPeak = peakAbs;

      var backupPromise;
      if (backupRecorder && backupRecorder.state !== 'inactive') {
        var rec = backupRecorder;
        backupPromise = new Promise(function (resolve) {
          var done = false;
          var finish = function () { if (!done) { done = true; resolve(); } };
          rec.onstop = finish;
          setTimeout(finish, 250);
          try { rec.stop(); } catch (e) { finish(); }
        });
      } else {
        backupPromise = Promise.resolve();
      }

      backupPromise.then(function () {
        var capturedBackup = backupChunks.slice();
        releaseAudioHardware();
        pcmChunks = [];
        backupChunks = [];

        if (elapsedMs < MIN_DURATION_MS) {
          removeBar();
          setState('idle');
          onToast(t('说话时间太短，点一下或按住再说', 'Recording too short, please try again'));
          return;
        }

        var wavPayload = encodeWav16k(capturedChunks, capturedRate);
        if (wavPayload) {
          if (capturedMaxRms < 0.002 && capturedPeak < 0.01) {
            removeBar();
            setState('idle');
            onToast(t('没录到声音，请靠近麦克风再试', 'No speech detected, please try again'));
            return;
          }
          dispatchCapturedAudio(wavPayload, targetMode);
          return;
        }

        if (capturedBackup.length) {
          var mp4Blob = new Blob(capturedBackup, { type: 'audio/mp4' });
          blobToBase64(mp4Blob).then(function (b64) {
            dispatchCapturedAudio({ audioBase64: b64, format: 'm4a', durationMs: elapsedMs }, targetMode);
          }).catch(function () {
            removeBar();
            setState('idle');
            onToast(t('录音读取失败，请重试', 'Could not read audio'));
          });
          return;
        }

        removeBar();
        setState('idle');
        onToast(t('没录到有效音频，请检查麦克风后重试', 'No audio captured'));
      });
    }

    function runTranscription(payload, directSend) {
      if (destroyed) return;
      setState('transcribing');
      renderTranscribingBar();
      abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var myCtrl = abortCtrl;

      Promise.resolve(transcribe({
        audioBase64: payload.audioBase64,
        format: payload.format,
        durationMs: payload.durationMs,
        signal: myCtrl ? myCtrl.signal : undefined,
      })).then(function (res) {
        if (destroyed || (myCtrl && myCtrl.signal.aborted)) return;
        abortCtrl = null;
        removeBar();
        setState('idle');
        var text = String((res && res.text) || '').trim();
        if (!text || (res && res.empty)) {
          onToast(t('没听清具体内容，请靠近麦克风再说一次', 'Could not catch that, please try again'));
          return;
        }
        insertTranscript(text);
        if (directSend && !isBusy()) {
          onDirectSend();
        } else {
          try { textareaEl.focus(); } catch (e) {}
        }
      }).catch(function (err) {
        if (destroyed || (myCtrl && myCtrl.signal.aborted) || (err && err.name === 'AbortError')) {
          return;
        }
        abortCtrl = null;
        removeBar();
        setState('idle');
        var msg = (err && err.message) ? err.message : t('语音识别失败，请稍后重试', 'Voice recognition failed');
        onToast(msg);
      });
    }

    function onWindowPointerMove(e) {
      if (!pointerActive || (pointerId !== null && e.pointerId !== pointerId)) return;
      if (!holdActivated || state !== 'recording') return;
      var dy = pointerStartY - e.clientY;
      var dx = e.clientX - pointerStartX;
      var nextAction = dy > SLIDE_CANCEL_PX ? 'cancel' : (dx < -SLIDE_EDIT_PX ? 'edit' : 'send');
      if (nextAction !== slideAction) {
        slideAction = nextAction;
        if (barEl) {
          barEl.classList.toggle('is-slide-cancel', slideAction === 'cancel');
          barEl.classList.toggle('is-slide-edit', slideAction === 'edit');
        }
        if (hintEl) {
          hintEl.textContent = slideAction === 'cancel'
            ? t('松开取消录音', 'Release to cancel')
            : (slideAction === 'edit'
              ? t('松开转文字编辑', 'Release to edit text')
              : t('松手直接发送 · 上滑取消 · 左滑转字', 'Release to send · Up cancel · Left edit'));
        }
      }
    }

    function onWindowPointerUp(e) {
      if (!pointerActive || (pointerId !== null && e.pointerId !== pointerId)) return;
      var wasHold = holdActivated;
      var wasAction = slideAction;
      clearPointerListeners();
      if (wasHold && state === 'recording') {
        if (wasAction === 'cancel') {
          resetToIdle();
          onToast(t('已取消录音', 'Recording cancelled'));
        } else if (wasAction === 'edit') {
          finishRecording('edit');
        } else {
          finishRecording('send');
        }
      }
    }

    function onMicPointerDown(e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (state !== 'idle' || isBusy()) return;
      if (e.cancelable) e.preventDefault();
      pointerActive = true;
      pointerId = e.pointerId;
      pointerStartX = e.clientX;
      pointerStartY = e.clientY;
      holdActivated = false;
      slideAction = 'send';
      window.addEventListener('pointermove', onWindowPointerMove, { passive: true });
      window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
      window.addEventListener('pointercancel', onWindowPointerUp, { passive: true });
      startRecording();
    }

    function onMicClick(e) {
      if (e.detail === 0 && state === 'idle' && !isBusy()) {
        e.preventDefault();
        startRecording();
      }
    }

    function onPageHide() {
      if (state !== 'idle') resetToIdle();
    }

    micBtn.addEventListener('pointerdown', onMicPointerDown);
    micBtn.addEventListener('click', onMicClick);
    window.addEventListener('pagehide', onPageHide);

    return {
      getState: function () { return state; },
      cancel: resetToIdle,
      destroy: function () {
        destroyed = true;
        micBtn.removeEventListener('pointerdown', onMicPointerDown);
        micBtn.removeEventListener('click', onMicClick);
        window.removeEventListener('pagehide', onPageHide);
        resetToIdle();
      },
    };
  }

  global.TOSVenoVoice = {
    mount: mountVenoVoice,
    encodeWav16k: encodeWav16k,
    joinDraft: joinTranscriptWithDraft,
  };
})(window);
