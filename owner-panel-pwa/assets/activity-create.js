// 新建活动：老板端 4.0 通用底部表单。写活动表后员工端日历（attendance-panel）直接可见。
// 用法：TOSActivityCreate.bind(按钮元素, 保存成功后的回调)。
(function () {
  var node = document.querySelector('script[src*="activity-create.js"]');
  var API = window.OWNER4_API_BASE || (node && node.src ? new URL('.', node.src).pathname.replace(/\/?assets\/$/, '') : '');

  function storeDate() {
    return new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
  }

  function open(onSaved, preset) {
    if (document.querySelector('[data-od="op-activity-sheet"]')) return;
    var wrap = document.createElement('div');
    wrap.setAttribute('data-od', 'op-activity-sheet');
    wrap.className = 'fixed inset-0 z-[70] flex items-end';
    wrap.innerHTML = '<div class="absolute inset-0 bg-ink/35" data-close></div>'
      + '<div class="relative w-full bg-paper rounded-t-[28px] px-5 pt-4 pb-[calc(20px+env(safe-area-inset-bottom))] max-h-[88vh] overflow-y-auto">'
      + '<div class="flex items-center justify-between"><h3 class="font-title-md text-[17px] font-semibold text-ink">新建活动</h3>'
      + '<button type="button" class="w-8 h-8 rounded-full bg-cream flex items-center justify-center active:opacity-60" data-close><span class="material-symbols-outlined text-[18px] text-muted">close</span></button></div>'
      + '<p class="font-label-sm text-[11px] text-muted mt-1">保存后直接出现在员工端日历</p>'
      + '<div class="mt-4 space-y-3">'
      + '<label class="block"><span class="font-label-sm text-[11px] text-muted">活动标题</span>'
      + '<input data-ac="title" type="text" maxlength="40" placeholder="例如：BSG 会员活动" class="mt-1 w-full h-11 rounded-[14px] bg-cream px-3 font-body-sm text-[14px] text-ink outline-none" style="box-shadow:0 0 0 1px #dddcd5" /></label>'
      + '<div class="grid grid-cols-2 gap-3">'
      + '<label class="block"><span class="font-label-sm text-[11px] text-muted">日期</span>'
      + '<input data-ac="date" type="date" class="mt-1 w-full h-11 rounded-[14px] bg-cream px-3 font-body-sm text-[14px] text-ink outline-none" style="box-shadow:0 0 0 1px #dddcd5" /></label>'
      + '<label class="block"><span class="font-label-sm text-[11px] text-muted">类型</span>'
      + '<select data-ac="type" class="mt-1 w-full h-11 rounded-[14px] bg-cream px-3 font-body-sm text-[14px] text-ink outline-none appearance-none" style="box-shadow:0 0 0 1px #dddcd5">'
      + '<option>活动</option><option>新品</option><option>推广</option><option>其他</option></select></label>'
      + '</div>'
      + '<label class="block"><span class="font-label-sm text-[11px] text-muted">负责人（可不填）</span>'
      + '<input data-ac="owner" type="text" maxlength="20" placeholder="例如：店长" class="mt-1 w-full h-11 rounded-[14px] bg-cream px-3 font-body-sm text-[14px] text-ink outline-none" style="box-shadow:0 0 0 1px #dddcd5" /></label>'
      + '<label class="block"><span class="font-label-sm text-[11px] text-muted">说明（可不填）</span>'
      + '<textarea data-ac="note" rows="2" maxlength="200" placeholder="时间、参与人、准备事项" class="mt-1 w-full rounded-[14px] bg-cream px-3 py-2.5 font-body-sm text-[14px] text-ink outline-none resize-none" style="box-shadow:0 0 0 1px #dddcd5"></textarea></label>'
      + '</div>'
      + '<p class="font-label-sm text-[11px] text-risk mt-2 hidden" data-ac="error"></p>'
      + '<button type="button" class="mt-4 w-full h-12 rounded-[16px] bg-ink text-paper font-label-md text-[14px] font-semibold active:opacity-80" data-ac="submit">保存活动</button>'
      + '</div>';
    document.body.appendChild(wrap);
    var dateInput = wrap.querySelector('[data-ac="date"]');
    dateInput.value = (preset && preset.date) || storeDate();
    wrap.querySelector('[data-ac="title"]').focus();
    wrap.addEventListener('click', function (event) {
      if (event.target.closest('[data-close]')) wrap.remove();
    });
    wrap.querySelector('[data-ac="submit"]').addEventListener('click', async function () {
      var button = this;
      var errorBox = wrap.querySelector('[data-ac="error"]');
      var payload = {
        title: wrap.querySelector('[data-ac="title"]').value.trim(),
        event_date: dateInput.value,
        type: wrap.querySelector('[data-ac="type"]').value,
        owner: wrap.querySelector('[data-ac="owner"]').value.trim(),
        note: wrap.querySelector('[data-ac="note"]').value.trim()
      };
      if (!payload.title) { errorBox.textContent = '请填活动标题'; errorBox.classList.remove('hidden'); return; }
      if (!payload.event_date) { errorBox.textContent = '请选择活动日期'; errorBox.classList.remove('hidden'); return; }
      button.disabled = true;
      button.textContent = '保存中…';
      errorBox.classList.add('hidden');
      try {
        var res = await fetch(API + '/owner/v1/owner/calendar/activities', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        var body = await res.json().catch(function () { return null; });
        if (!res.ok || !body || body.code !== 0) throw new Error((body && body.msg) || '保存失败');
        wrap.remove();
        if (typeof onSaved === 'function') onSaved();
      } catch (error) {
        errorBox.textContent = error.message || '保存失败，稍后重试';
        errorBox.classList.remove('hidden');
        button.disabled = false;
        button.textContent = '保存活动';
      }
    });
  }

  // preset 可以是对象或函数（函数在打开时求值，用来带上页面当前选中的日期）。
  function bind(button, onSaved, preset) {
    if (!button || button.getAttribute('data-ac-bound')) return;
    button.setAttribute('data-ac-bound', '1');
    button.addEventListener('click', function () {
      open(onSaved, typeof preset === 'function' ? preset() : preset);
    });
  }

  window.TOSActivityCreate = { open: open, bind: bind };
})();
