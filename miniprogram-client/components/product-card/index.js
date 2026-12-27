const cart = require('../../utils/cart');
const { getToken } = require('../../utils/auth');
const { t, isEn, applyI18n } = require('../../utils/i18n');
const { unitLabel } = require('../../utils/format');
const { READONLY_CATALOG_PREVIEW, LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT } = require('../../config');

const SHEET_CUTOUT_IDS = {
  '1024': 1, '1025': 1, '1026': 1, '1027': 1, '1028': 1, '1029': 1, '1030': 1,
  '1031': 1, '1032': 1, '1033': 1, '1034': 1, '1035': 1, '1036': 1,
  '1043': 2, '1047': 2, '1048': 2, '1049': 2, '1050': 2, '1051': 2, '1052': 2,
  '1091': 3, '1092': 3, '1093': 3, '1094': 3, '1095': 3, '1096': 3
};
const SHEET_STATIC_UNFRAMED_IDS = {
  '1037': 1, '1038': 1, '1053': 1, '1054': 1, '1090': 1, '1097': 1, '1098': 1
};

function safeWinWidth() {
  if (typeof wx !== 'undefined' && wx) {
    const info = typeof wx.getWindowInfo === 'function'
      ? wx.getWindowInfo()
      : (typeof wx.getSystemInfoSync === 'function' ? wx.getSystemInfoSync() : null);
    if (info && Number(info.windowWidth) > 0) return Number(info.windowWidth);
  }
  return 390;
}

Component({
  properties: { item: { type: Object, value: null } },
  data: { selected: {}, selectedMap: {}, qty: 1, unitPrice: 0, totalPrice: 0,
    readOnly: true, adding: false, imageError: false, imageUrl: '', imageIndex: -1, imageAttempt: 0, showBig: false,
    addError: '', unitText: '', paymentPilot: !!PAYMENT_PILOT,
    sheetScrollTop: 0, sheetScrollAnim: false, sheetWinWidth: 390, sheetOpenGen: 0,
    morphEnabled: false, descExpanded: false, descCollapsible: false, hasIngBlock: false,
    summaryText: '', selectedSummary: '', hasMoreBelow: false, sheetCompact: false, cutoutId: '', cutoutPkg: 0, cutoutFailed: false, cutoutLoaded: false, staticUnframed: false, imageMode: 'aspectFit' },
  observers: {
    item(item) {
      const generation = this._generation = (this._generation || 0) + 1;
      this._owner = getToken();
      this._clearCutoutWatchdog();
      this._clearImgRetry();
      applyI18n(this);
      const selected = {};
      ((item && item.modifiers) || []).forEach(group => {
        selected[group.id] = group.type === 'single' && group.options.length ? [group.options[0].id] : [];
      });
      const cards = (item && item.cardImages) || [];
      const meta = this._sheetMeta(item);
      this.setData({ selected, selectedMap: this._map(selected), qty: 1, readOnly: this._isReadOnly(item),
        imageUrl: cards.length ? cards[0].url : (item && item.img) || '', imageIndex: cards.length ? 0 : -1,
        imageAttempt: this.data.imageAttempt + 1, showBig: false,
        adding: !!this._adding, imageError: false, addError: '',
        unitText: item ? unitLabel(item.unit, isEn()) || item.unitLabel || '' : '',
        sheetScrollTop: 0, sheetScrollAnim: false, sheetWinWidth: safeWinWidth(), sheetOpenGen: generation,
        descExpanded: false, selectedSummary: '', sheetCompact: false, ...meta }, () => {
        this._calc();
        if (meta.morphEnabled && meta.cutoutId && typeof setTimeout === 'function' && typeof wx !== 'undefined' && wx && typeof wx.getSystemInfoSync === 'function') {
          this._cutoutWatchTimer = setTimeout(() => {
            this._cutoutWatchTimer = null;
            if (!this._detached && generation === this._generation && !this.data.cutoutLoaded && !this.data.cutoutFailed) {
              this.setData({ cutoutFailed: true });
            }
          }, 1500);
        }
      });
    }
  },
  lifetimes: { detached() { this._detached = true; this._clearCutoutWatchdog(); this._clearImgRetry(); this._generation = (this._generation || 0) + 1; } },
  methods: {
    noop() {},
    _current(generation) { return !this._detached && generation === this._generation && getToken() === this._owner; },
    _isReadOnly(item) {
      const draft = !!FORMAL_CHECKOUT && !PAYMENT_PILOT && item && item.draftSelectable === true;
      return !!LOGIN_PILOT || !!READONLY_CATALOG_PREVIEW || !item ||
        (!draft && (item.previewReadonly || item.orderable === false)) || !item.is_available || !!item.soldOut;
    },
    _map(selected) {
      const map = {};
      Object.keys(selected).forEach(group => selected[group].forEach(option => { map[group + ':' + option] = true; }));
      return map;
    },
    _sheetMeta(item) {
      if (!item) return { summaryText: '', hasIngBlock: false, descCollapsible: false, morphEnabled: false, hasMoreBelow: false, cutoutId: '', cutoutPkg: 0, cutoutFailed: false, cutoutLoaded: false, staticUnframed: false, imageMode: 'aspectFit' };
      const notes = Array.isArray(item.tastingNotes) ? item.tastingNotes : [];
      const noteText = notes
        .map(note => note && (note.label ? note.label + '：' + (note.value || '') : (note.value || '')))
        .filter(Boolean)
        .join(' / ');
      const base = noteText || item.desc || '';
      const parts = [];
      if (base) parts.push(base);
      if (item.story && item.story !== base) parts.push(item.story);
      const summaryText = parts.join(' · ') || item.flavorFamily || '';
      const hasIngBlock = !!(item.flavorFamily || notes.length || item.desc || item.story);
      const descCollapsible = summaryText.length > 36
        || notes.length > 1
        || !!(item.desc && item.story)
        || !!(item.flavorFamily && (item.desc || item.story || notes.length));
      const hasOptions = Array.isArray(item.modifiers) && item.modifiers.some(
        g => g && (g.type === 'multi' || !g.required || (Array.isArray(g.options) && g.options.length > 1))
      );
      const cards = Array.isArray(item.cardImages) ? item.cardImages : [];
      const baseImg = cards.length ? cards[0].url : (item.img || '');
      const pkg = SHEET_CUTOUT_IDS[String(item.id)] || 0;
      const useCutout = hasOptions && cards.length <= 1 && pkg > 0 && (!baseImg || /^https:\/\/cdn\.example\.invalid\//.test(baseImg));
      const unframed = !hasOptions && (cards.length > 1 || !!SHEET_STATIC_UNFRAMED_IDS[String(item.id)]);
      const imageMode = (!hasOptions && cards.length <= 1 && !!SHEET_STATIC_UNFRAMED_IDS[String(item.id)]) ? 'aspectFill' : 'aspectFit';
      return { summaryText, hasIngBlock, descCollapsible, morphEnabled: hasOptions, hasMoreBelow: hasOptions, cutoutId: useCutout ? String(item.id) : '', cutoutPkg: useCutout ? pkg : 0, cutoutFailed: false, cutoutLoaded: false, staticUnframed: unframed, imageMode };
    },
    toggleDesc() {
      this.setData({ descExpanded: !this.data.descExpanded });
    },
    scrollToSpecs() {
      if (!this.data.morphEnabled) return;
      const base = Math.round(612 * (this.data.sheetWinWidth || 390) / 750);
      const next = this.data.sheetScrollTop === base ? base + 1 : base;
      this.setData({ sheetScrollAnim: true, sheetScrollTop: next });
    },
    onSheetTouchStart() {
      if (this.data.sheetScrollAnim) this.setData({ sheetScrollAnim: false });
    },
    onSheetCompactChange(detail) {
      const compact = !!(detail && detail.compact);
      if (this.data.sheetCompact !== compact) this.setData({ sheetCompact: compact });
    },
    selectCardImage(event) {
      const index = Number(event.currentTarget.dataset.index);
      const cards = (this.data.item && this.data.item.cardImages) || [];
      if (!Number.isInteger(index) || !cards[index]) return;
      this.setData({ imageUrl: cards[index].url, imageIndex: index, imageError: false,
        imageAttempt: this.data.imageAttempt + 1, cutoutId: '', cutoutPkg: 0, showBig: false });
    },
    _clearCutoutWatchdog() {
      if (this._cutoutWatchTimer != null && typeof clearTimeout === 'function') {
        clearTimeout(this._cutoutWatchTimer);
      }
      this._cutoutWatchTimer = null;
    },
    _clearImgRetry() {
      if (this._imgRetryTimer != null && typeof clearTimeout === 'function') {
        clearTimeout(this._imgRetryTimer);
      }
      this._imgRetryTimer = null;
    },
    onCutoutLoad() {
      this._clearCutoutWatchdog();
      if (!this.data.cutoutLoaded) this.setData({ cutoutLoaded: true });
    },
    onCutoutError() {
      this._clearCutoutWatchdog();
      if (!this.data.cutoutFailed) this.setData({ cutoutFailed: true });
    },
    onImageError(event) {
      const { src, attempt } = event.currentTarget.dataset;
      if (src !== this.data.imageUrl || Number(attempt) !== this.data.imageAttempt) return;
      this.setData({ imageError: true });
      if (src && /^https:\/\/cdn\.example\.invalid\//.test(src) && typeof setTimeout === 'function' && typeof wx !== 'undefined' && wx && typeof wx.getSystemInfoSync === 'function') {
        this._autoImgRetries = this._autoImgRetries || Object.create(null);
        if ((this._autoImgRetries[src] || 0) < 1) {
          this._autoImgRetries[src] = (this._autoImgRetries[src] || 0) + 1;
          const gen = this._generation;
          this._clearImgRetry();
          this._imgRetryTimer = setTimeout(() => {
            this._imgRetryTimer = null;
            if (!this._detached && gen === this._generation && this.data.imageUrl === src && this.data.imageError) {
              this.retryImage();
            }
          }, 350);
        }
      }
    },
    retryImage() {
      if (this.data.imageError) this.setData({ imageError: false, imageAttempt: this.data.imageAttempt + 1 });
    },
    previewImg() {
      const hasCutout = !!(this.data.morphEnabled && this.data.cutoutId && !this.data.cutoutFailed);
      if (hasCutout || (this.data.imageUrl && !this.data.imageError)) this.setData({ showBig: true });
    },
    closeBig() { this.setData({ showBig: false }); },
    close() { if (!this._adding) { this._clearCutoutWatchdog(); this._clearImgRetry(); this.triggerEvent('close'); } },
    onOptionTap(event) {
      if (this._adding || !this.data.item) return;
      const { group, option } = event.currentTarget.dataset;
      const spec = (this.data.item.modifiers || []).find(value => value.id === group);
      if (!spec || !spec.options.some(value => value.id === option)) return;
      const selected = { ...this.data.selected };
      const old = selected[group] || [];
      selected[group] = spec.type === 'single' ? [option] : old.includes(option) ? old.filter(value => value !== option) : old.concat(option);
      this.setData({ selected, selectedMap: this._map(selected), addError: '' }, this._calc);
    },
    plus() {
      if (!this._adding && !PAYMENT_PILOT && Number.isSafeInteger(this.data.qty + 1)) this.setData({ qty: this.data.qty + 1 }, this._calc);
    },
    minus() { if (!this._adding && this.data.qty > 1) this.setData({ qty: this.data.qty - 1 }, this._calc); },
    _calc() {
      const item = this.data.item;
      if (!item) return;
      let cents = Math.round(item.price * 100);
      const pickedNames = [];
      (item.modifiers || []).forEach(group => (this.data.selected[group.id] || []).forEach(id => {
        const option = group.options.find(value => value.id === id);
        if (option) {
          cents += Math.round(option.price * 100);
          if (option.name) pickedNames.push(option.name);
        }
      }));
      this.setData({ unitPrice: cents / 100, totalPrice: cents * this.data.qty / 100, selectedSummary: pickedNames.join(' / ') });
    },
    async addCart() {
      if (this._adding) return;
      const item = this.data.item, generation = this._generation;
      if (!this._current(generation)) { this.close(); return; }
      if (this._isReadOnly(item)) return;
      const modifiers = [];
      for (const group of item.modifiers || []) {
        const picked = this.data.selected[group.id] || [];
        if (group.required && !picked.length) { this.setData({ addError: t('sheet_pick') + group.name }); return; }
        picked.forEach(id => {
          const option = group.options.find(value => value.id === id);
          if (option) modifiers.push({ group: group.name, groupId: group.id,
            optionId: option.id, optionName: option.name, price: option.price });
        });
      }
      const operation = this._adding = {};
      this.setData({ adding: true, addError: '' });
      try {
        // Use the same cart entry point as the menu. It owns table/round guards,
        // local drafts and shared-cart synchronization; no order or payment here.
        const result = await cart.add({ menuItemId: item.id, name: item.cn || item.name, cn: item.cn || item.name,
          basePrice: item.price, img: item.img, modifiers, qty: this.data.qty });
        if (!this._current(generation)) return;
        if (result === false) { this.setData({ addError: t('recommend_not_added') }); return; }
        wx.showToast({ title: t('recommend_added'), icon: 'success' });
        this.triggerEvent('close');
      } catch (error) {
        if (this._current(generation)) this.setData({ addError: t('recommend_add_unknown') });
      } finally {
        if (this._adding === operation) this._adding = null;
        if (!this._detached) this.setData({ adding: false });
      }
    }
  }
});
