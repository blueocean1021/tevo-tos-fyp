/* 飞书（Lark）复制粘贴修复：
   飞书桌面端/网页端复制消息气泡、卡片或 @ 提及时，常把 text/plain 写成纯空格/不可见字符，
   而把真实文字藏在 text/html 或 data-lark-record-data JSON 属性里；原生 textarea 只读 text/plain，
   导致粘贴进去变成一堆空格。本模块统一从 text/plain + text/html + data-lark-record-data 提取干净正文。 */
(function (root) {
  'use strict';

  function decodeEntities(str) {
    return String(str || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&amp;/gi, '&')
      .replace(/&#x([0-9a-f]+);/gi, function (_, hex) {
        try { return String.fromCodePoint(parseInt(hex, 16)); } catch (e) { return ''; }
      })
      .replace(/&#(\d+);/g, function (_, dec) {
        try { return String.fromCodePoint(parseInt(dec, 10)); } catch (e) { return ''; }
      });
  }

  function normalizeInvisible(str) {
    return String(str || '')
      .replace(/[\u200B-\u200D\uFEFF\u2060]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\r\n?/g, '\n');
  }

  function extractFromLarkJson(html) {
    var out = [];
    var seen = {};
    var re = /data-lark-record-data=(["'])([\s\S]*?)\1/gi;
    var m;
    function pushText(val) {
      if (typeof val !== 'string') return;
      var s = normalizeInvisible(val).trim();
      if (!s || seen[s]) return;
      seen[s] = true;
      out.push(s);
    }
    function walk(node, key) {
      if (!node) return;
      if (typeof node === 'string') {
        if (key === 'content' || key === 'title' || key === 'text' || /^\d+$/.test(String(key))) {
          pushText(node);
        }
        return;
      }
      if (Array.isArray(node)) {
        for (var i = 0; i < node.length; i++) walk(node[i], '');
        return;
      }
      if (typeof node !== 'object') return;
      if (node.initialAttributedTexts && node.initialAttributedTexts.text) {
        var textMap = node.initialAttributedTexts.text;
        if (typeof textMap === 'string') pushText(textMap);
        else if (typeof textMap === 'object') {
          Object.keys(textMap).sort(function (a, b) { return Number(a) - Number(b); }).forEach(function (k) {
            pushText(textMap[k]);
          });
        }
      }
      var keys = Object.keys(node);
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j];
        if (k === 'initialAttributedTexts' || k === 'attribs' || k === 'styles' || k === 'apool') continue;
        walk(node[k], k);
      }
    }
    while ((m = re.exec(String(html || ''))) !== null) {
      try {
        var decoded = decodeEntities(m[2]);
        var parsed = JSON.parse(decoded);
        walk(parsed, '');
      } catch (e) {}
    }
    return out.join('\n');
  }

  function htmlToText(html) {
    var raw = String(html || '');
    if (!raw) return '';
    var cleaned = raw
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(style|script|svg|noscript|head|title)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|section|article)>/gi, '\n')
      .replace(/<[^>]+>/g, '');
    var text = normalizeInvisible(decodeEntities(cleaned));
    if (!text.replace(/\s+/g, '').length) {
      text = extractFromLarkJson(raw);
    }
    return text;
  }

  function cleanWhitespace(text, opts) {
    var fromFeishu = !!(opts && opts.fromFeishu);
    var s = normalizeInvisible(text);
    var hasSpaceWalls = fromFeishu || /(?:^|\n)[ \t]{3,}|[ \t]{4,}|\n{3,}/.test(s);
    if (!hasSpaceWalls) {
      // 哪怕不是飞书，也把纯空白粘贴压干净，避免只贴进一堆空格。
      return s.replace(/\s+/g, '').length ? s : '';
    }
    var lines = s.split('\n').map(function (line) {
      return line.replace(/[ \t]{2,}/g, ' ').trim();
    });
    var joined = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    return joined;
  }

  function extractPasteText(input) {
    var plainRaw = normalizeInvisible(input && input.plain);
    var htmlRaw = String((input && input.html) || '');
    var isFeishuHtml = /data-lark|feishu|lark-/i.test(htmlRaw);
    var htmlText = htmlRaw ? htmlToText(htmlRaw) : '';
    var plainNonWs = plainRaw.replace(/\s+/g, '').length;
    var htmlNonWs = htmlText.replace(/\s+/g, '').length;

    var chosen = plainRaw;
    var usedHtml = false;
    if (plainNonWs === 0 && htmlNonWs > 0) {
      chosen = htmlText;
      usedHtml = true;
    } else if (isFeishuHtml && htmlNonWs > plainNonWs * 2 && plainNonWs < 10) {
      chosen = htmlText;
      usedHtml = true;
    } else if (plainNonWs === 0 && htmlRaw) {
      var larkFallback = extractFromLarkJson(htmlRaw);
      if (larkFallback.replace(/\s+/g, '').length > 0) {
        chosen = larkFallback;
        usedHtml = true;
      }
    }
    return cleanWhitespace(chosen, { fromFeishu: isFeishuHtml || usedHtml });
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { extractPasteText: extractPasteText };
  }
  if (root) {
    root.TOSPasteClean = { extractPasteText: extractPasteText };
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('paste', function (e) {
      var el = e.target;
      if (!el || el.tagName !== 'TEXTAREA') return;
      if (el.id !== 'composer' && !el.hasAttribute('data-prop-reply-input')) return;
      var cd = e.clipboardData || (typeof window !== 'undefined' && window.clipboardData);
      if (!cd) return;

      var plain = '';
      var html = '';
      try { plain = cd.getData('text/plain') || ''; } catch (err) {}
      try { html = cd.getData('text/html') || ''; } catch (err) {}

      var cleaned = extractPasteText({ plain: plain, html: html });
      if (!cleaned && el.id === 'composer' && cd.files && cd.files.length) {
        e.preventDefault();
        document.dispatchEvent(new CustomEvent('tos:paste-files', { detail: { files: cd.files } }));
        return;
      }
      if (!cleaned && !plain) return;
      if (cleaned === plain) return;

      e.preventDefault();
      var start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
      var end = typeof el.selectionEnd === 'number' ? el.selectionEnd : el.value.length;
      if (typeof el.setRangeText === 'function') {
        el.setRangeText(cleaned, start, end, 'end');
      } else {
        el.value = el.value.slice(0, start) + cleaned + el.value.slice(end);
        try { el.setSelectionRange(start + cleaned.length, start + cleaned.length); } catch (err) {}
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      try { el.scrollTop = el.scrollHeight; } catch (err) {}
    });
  }
})(typeof window !== 'undefined' ? window : globalThis);
