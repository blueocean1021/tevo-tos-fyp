/* 图表点按：任何带 data-tip 的元素被点击/触摸时，在屏幕上浮出数值 */
(function () {
  var tip = null, hideTimer = null;

  function ensureTip() {
    if (tip) return tip;
    tip = document.createElement('div');
    tip.style.cssText = 'position:fixed;z-index:9999;pointer-events:none;' +
      'background:#1a2238;color:#fcfbf8;font:500 12px/1.5 -apple-system,"PingFang SC","Microsoft YaHei",sans-serif;' +
      'padding:7px 10px;border-radius:10px;box-shadow:0 8px 22px rgba(26,34,56,.24);' +
      'opacity:0;transform:translate(-50%,-175%) scale(.94);' +
      'transition:opacity .16s ease,transform .16s ease;white-space:nowrap;max-width:70vw';
    document.body.appendChild(tip);
    return tip;
  }

  function show(x, y, text) {
    var t = ensureTip();
    t.textContent = text;
    t.style.left = x + 'px';
    t.style.top = y + 'px';
    t.style.opacity = '1';
    t.style.transform = 'translate(-50%,-175%) scale(1)';
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, 4000);
  }

  function hide() {
    if (!tip) return;
    tip.style.opacity = '0';
    tip.style.transform = 'translate(-50%,-175%) scale(.94)';
    document.querySelectorAll('circle.c-tap-dot').forEach(function (c) { c.remove(); });
  }

  function markPoint(node) {
    var svg = node.ownerSVGElement;
    if (!svg) return;
    svg.querySelectorAll('circle.c-tap-dot').forEach(function (c) { c.remove(); });
    var dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('class', 'c-tap-dot');
    dot.setAttribute('cx', node.getAttribute('cx'));
    dot.setAttribute('cy', node.getAttribute('cy'));
    dot.setAttribute('r', '5');
    dot.setAttribute('fill', '#a8874a');
    dot.setAttribute('stroke', '#fcfbf8');
    dot.setAttribute('stroke-width', '2');
    svg.appendChild(dot);
  }

  var st = document.createElement('style');
  st.textContent = 'div[data-tip]{transition:transform .16s ease}div[data-tip]:active{transform:scale(.96)}';
  document.head.appendChild(st);

  document.addEventListener('click', function (e) {
    var node = e.target.closest ? e.target.closest('[data-tip]') : null;
    if (!node) { hide(); return; }
    var r = node.getBoundingClientRect();
    show(r.left + r.width / 2, r.top, node.getAttribute('data-tip'));
    if (node.tagName.toLowerCase() === 'circle' && node.classList.contains('c-hit')) markPoint(node);
  }, true);

  document.addEventListener('scroll', hide, { passive: true });
})();
