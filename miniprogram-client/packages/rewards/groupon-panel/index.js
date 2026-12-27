const grouponApi = require('../../../api/groupon');

const TEMPERATURES = ['热萃', '冷泡'];

function formatMoney(fen) {
  const n = Number(fen || 0);
  return (n / 100).toFixed(n % 100 ? 2 : 0);
}

function buildGroupStates(groups, savedSelection) {
  return (groups || []).map((group, gIdx) => {
    const items = group.items || [];
    const saved = Array.isArray(savedSelection) ? savedSelection[gIdx] : null;
    if (saved && Array.isArray(saved.counts) && saved.counts.length === items.length) {
      return {
        counts: saved.counts.slice(),
        temps: (saved.temps || items.map(() => [])).map(list => (Array.isArray(list) ? list.slice() : [])),
      };
    }
    return {
      counts: items.map(() => (group.choice_type === 'FIXED' ? 1 : 0)),
      temps: items.map(item => (group.choice_type === 'FIXED' && item.allow_temp_switch ? [TEMPERATURES[0]] : [])),
    };
  });
}

function sumCounts(counts) {
  return (counts || []).reduce((acc, n) => acc + Number(n || 0), 0);
}

function computeDetailView(coupon, groupStates) {
  const groups = (coupon && coupon.groups) || [];
  let missing = 0;
  const viewGroups = groups.map((group, gIdx) => {
    const state = groupStates[gIdx] || { counts: [], temps: [] };
    const total = sumCounts(state.counts);
    const choiceNum = Number(group.choice_num || 0);
    const need = group.choice_type === 'FIXED' ? 0 : Math.max(0, choiceNum - total);
    missing += need;
    const ruleLabel = group.choice_type === 'FIXED'
      ? '固定搭配'
      : (group.choice_type === 'REPEATABLE' ? '可重复选' : '不可重复选');
    return {
      groupId: group.group_id,
      name: group.name,
      choiceType: group.choice_type,
      choiceNum,
      total,
      done: group.choice_type === 'FIXED' || total === choiceNum,
      ruleLabel,
      items: (group.items || []).map((item, iIdx) => {
        const qty = Number(state.counts[iIdx] || 0);
        const temps = item.allow_temp_switch ? (state.temps[iIdx] || []) : [];
        return {
          goodsId: item.goods_id,
          name: item.name,
          specName: item.spec_name || '',
          allowTempSwitch: !!item.allow_temp_switch,
          qty,
          plusDisabled: total >= choiceNum,
          temps: temps.map((val, unitIdx) => ({
            unitIdx,
            label: '第 ' + (unitIdx + 1) + ' 壶',
            value: val,
          })),
        };
      }),
    };
  });
  return { viewGroups, missing };
}

function buildSelectionsPayload(coupon, groupStates) {
  const selections = [];
  const groups = (coupon && coupon.groups) || [];
  groups.forEach((group, gIdx) => {
    const state = groupStates[gIdx] || { counts: [], temps: [] };
    (group.items || []).forEach((item, iIdx) => {
      const qty = Number(state.counts[iIdx] || 0);
      if (qty <= 0) return;
      if (item.allow_temp_switch) {
        const temps = state.temps[iIdx] || [];
        TEMPERATURES.forEach(temp => {
          const countForTemp = temps.filter(t => t === temp).length;
          if (countForTemp > 0) {
            selections.push({
              group_id: group.group_id,
              goods_id: item.goods_id,
              quantity: countForTemp,
              temp_note: temp,
            });
          }
        });
      } else {
        selections.push({
          group_id: group.group_id,
          goods_id: item.goods_id,
          quantity: qty,
        });
      }
    });
  });
  return selections;
}

Component({
  properties: {
    lang: { type: String, value: 'zh' },
    tableLabel: { type: String, value: '' },
    takeawayMode: { type: Boolean, value: false },
    attachedCoupons: { type: Array, value: [] },
    editCode: { type: String, value: '' },
    origin: { type: String, value: 'menu' },
  },
  data: {
    mode: 'home', // 'home' | 'paste' | 'detail'
    codeInput: '',
    pasteInput: '',
    busy: false,
    errorMsg: '',
    editing: false,
    directEdit: false,
    checkToken: '',
    activeCoupon: null,
    activeCodeFormatted: '',
    activeBuyYuan: '0',
    activeValueYuan: '0',
    activePoints: 0,
    viewGroups: [],
    missingCount: 0,
    temperatures: TEMPERATURES,
  },
  observers: {
    editCode(code) {
      if (code) this._openEditByCode(code);
    },
  },
  lifetimes: {
    attached() {
      if (this.data.editCode) {
        this._openEditByCode(this.data.editCode);
      }
    },
  },
  methods: {
    resetToHome() {
      this._groupStates = [];
      this.setData({
        mode: 'home',
        busy: false,
        errorMsg: '',
        editing: false,
        directEdit: false,
        activeCoupon: null,
        viewGroups: [],
        missingCount: 0,
      });
    },
    onClose() {
      if (!this.data.busy) this.triggerEvent('close');
    },
    onBack() {
      if (this.data.busy) return;
      if (this.data.directEdit) {
        this.triggerEvent('close');
        return;
      }
      this.resetToHome();
    },
    onCodeInput(e) {
      this.setData({ codeInput: (e.detail && e.detail.value) || '', errorMsg: '' });
    },
    onPasteInput(e) {
      this.setData({ pasteInput: (e.detail && e.detail.value) || '', errorMsg: '' });
    },
    openPasteMode() {
      if (this.data.busy) return;
      this.setData({ mode: 'paste', pasteInput: '', errorMsg: '' });
    },
    async onQuickClipboard() {
      if (this.data.busy) return;
      try {
        const res = await grouponApi.readClipboardCode();
        if (res.code) {
          this.setData({ codeInput: res.code, pasteInput: res.raw, errorMsg: '' });
          await this._verifyRaw(res.code);
        } else {
          this.setData({ mode: 'paste', pasteInput: res.raw || '', errorMsg: '未从剪贴板识别到团购券码，请检查或手动粘贴' });
        }
      } catch (err) {
        this.setData({ mode: 'paste', errorMsg: (err && err.userMessage) || '无法读取剪贴板，请手动粘贴' });
      }
    },
    async onScanTap() {
      if (this.data.busy) return;
      this.setData({ errorMsg: '' });
      try {
        const res = await grouponApi.scanCouponCode();
        if (res.cancelled || !res.code) return;
        this.setData({ codeInput: res.code });
        await this._verifyRaw(res.code, { inputSource: 'scan' });
      } catch (err) {
        this.setData({ errorMsg: (err && err.userMessage) || '扫码失败，请重试' });
      }
    },
    async onSubmitCode() {
      await this._verifyRaw(this.data.codeInput);
    },
    async onSubmitPaste() {
      await this._verifyRaw(this.data.pasteInput);
    },
    async _openEditByCode(code) {
      const snap = grouponApi.getCheckSnapshot(code);
      if (snap && snap.coupon && snap.checkToken) {
        this._enterDetail(snap.checkToken, snap.coupon, true, true, snap.selection);
        return;
      }
      // Fallback: re-verify read-only against backend to recover fresh groups & check_token.
      await this._verifyRaw(code, { directEdit: true });
    },
    async _verifyRaw(rawInput, opts = {}) {
      if (this.data.busy) return;
      const code = grouponApi.extractCouponCode(String(rawInput || ''));
      if (!code) {
        this.setData({ errorMsg: '没有读到有效券码，请检查是否为 10–20 位数字。' });
        return;
      }
      this.setData({ busy: true, errorMsg: '' });
      try {
        const verifyFn = this.data.takeawayMode ? grouponApi.verifyTakeawayCoupon : grouponApi.verifyCoupon;
        const res = await verifyFn({ rawCode: code, inputSource: opts.inputSource || 'paste' });
        if (!res.usable || !res.coupon) {
          this.setData({
            busy: false,
            errorMsg: res.message || '该团购券当前不可核销，请联系店员核对。',
          });
          return;
        }
        const attached = (this.data.attachedCoupons || []).find(item => item.coupon_code === res.coupon.coupon_code);
        const snap = grouponApi.getCheckSnapshot(res.coupon.coupon_code);
        this._enterDetail(res.check_token, res.coupon, !!attached, !!opts.directEdit, snap && snap.selection);
      } catch (err) {
        this.setData({
          busy: false,
          errorMsg: (err && err.userMessage) || '查券失败，请检查网络后重试。',
        });
      }
    },
    _enterDetail(checkToken, coupon, editing, directEdit, savedSelection) {
      const states = buildGroupStates(coupon.groups, savedSelection);
      this._groupStates = states;
      const { viewGroups, missing } = computeDetailView(coupon, states);
      this.setData({
        mode: 'detail',
        busy: false,
        errorMsg: '',
        editing: !!editing,
        directEdit: !!directEdit,
        checkToken,
        activeCoupon: coupon,
        activeCodeFormatted: grouponApi.formatCouponCode(coupon.coupon_code),
        activeBuyYuan: formatMoney(coupon.buy_price_fen),
        activeValueYuan: formatMoney(coupon.value_fen),
        activePoints: Number(coupon.estimated_points || Math.floor(Number(coupon.buy_price_fen || 0) / 100)),
        viewGroups,
        missingCount: missing,
      });
    },
    _syncDetail() {
      const { viewGroups, missing } = computeDetailView(this.data.activeCoupon, this._groupStates);
      this.setData({ viewGroups, missingCount: missing });
    },
    onPickUnique(e) {
      if (this.data.busy) return;
      const gIdx = Number(e.currentTarget.dataset.group);
      const iIdx = Number(e.currentTarget.dataset.option);
      const state = this._groupStates[gIdx];
      const group = this.data.activeCoupon.groups[gIdx];
      if (!state || !group || group.choice_type !== 'NON_REPEATABLE') return;
      const prev = state.counts[iIdx];
      const choiceNum = Number(group.choice_num || 1);
      if (choiceNum === 1) {
        state.counts = state.counts.map(() => 0);
        state.temps = state.temps.map(() => []);
        if (!prev) {
          state.counts[iIdx] = 1;
          if (group.items[iIdx].allow_temp_switch) state.temps[iIdx] = [TEMPERATURES[0]];
        }
      } else {
        if (prev) {
          state.counts[iIdx] = 0;
          state.temps[iIdx] = [];
        } else if (sumCounts(state.counts) < choiceNum) {
          state.counts[iIdx] = 1;
          if (group.items[iIdx].allow_temp_switch) state.temps[iIdx] = [TEMPERATURES[0]];
        }
      }
      this._syncDetail();
    },
    onStepMinus(e) {
      if (this.data.busy) return;
      const gIdx = Number(e.currentTarget.dataset.group);
      const iIdx = Number(e.currentTarget.dataset.option);
      const state = this._groupStates[gIdx];
      if (!state || state.counts[iIdx] <= 0) return;
      state.counts[iIdx] -= 1;
      if (state.temps[iIdx] && state.temps[iIdx].length) state.temps[iIdx].pop();
      this._syncDetail();
    },
    onStepPlus(e) {
      if (this.data.busy) return;
      const gIdx = Number(e.currentTarget.dataset.group);
      const iIdx = Number(e.currentTarget.dataset.option);
      const state = this._groupStates[gIdx];
      const group = this.data.activeCoupon.groups[gIdx];
      if (!state || !group || sumCounts(state.counts) >= Number(group.choice_num || 1)) return;
      state.counts[iIdx] += 1;
      if (group.items[iIdx].allow_temp_switch) state.temps[iIdx].push(TEMPERATURES[0]);
      this._syncDetail();
    },
    onTempTap(e) {
      if (this.data.busy) return;
      const gIdx = Number(e.currentTarget.dataset.group);
      const iIdx = Number(e.currentTarget.dataset.option);
      const unitIdx = Number(e.currentTarget.dataset.unit);
      const tempVal = e.currentTarget.dataset.temp;
      const state = this._groupStates[gIdx];
      if (!state || !state.temps[iIdx] || unitIdx >= state.temps[iIdx].length) return;
      state.temps[iIdx][unitIdx] = tempVal;
      this._syncDetail();
    },
    onReselectRow(e) {
      const code = e.currentTarget.dataset.code;
      if (code) this._openEditByCode(code);
    },
    async onConfirmAttach(e) {
      if (this.data.busy || !this.data.activeCoupon) return;
      if (this.data.missingCount > 0) {
        this.setData({ errorMsg: '还差 ' + this.data.missingCount + ' 项未选，请先选齐套餐内容。' });
        return;
      }
      const goCheckout = e.currentTarget.dataset.checkout === '1';
      const coupon = this.data.activeCoupon;
      const selections = buildSelectionsPayload(coupon, this._groupStates);
      const selectionState = this._groupStates.map(s => ({
        counts: s.counts.slice(),
        temps: s.temps.map(t => t.slice()),
      }));
      this.setData({ busy: true, errorMsg: '' });
      try {
        const reselectFn = this.data.takeawayMode ? grouponApi.reselectTakeawayCoupon : grouponApi.reselectCoupon;
        const attachFn = this.data.takeawayMode ? grouponApi.attachTakeawayCoupon : grouponApi.attachCoupon;
        if (this.data.editing) {
          await reselectFn({
            couponCode: coupon.coupon_code,
            checkToken: this.data.checkToken,
            selections,
            selectionState,
          });
        } else {
          await attachFn({
            checkToken: this.data.checkToken,
            selections,
            couponCode: coupon.coupon_code,
            selectionState,
          });
        }
        const wasEditing = !!this.data.editing;
        this.setData({ busy: false });
        this.triggerEvent('attached', { couponCode: coupon.coupon_code, goCheckout, editing: wasEditing });
      } catch (err) {
        this.setData({
          busy: false,
          errorMsg: (err && err.userMessage) || '加入团购券失败，请重试。',
        });
      }
    },
  },
});
