const app = getApp();
const cart = require('../../utils/cart');
const { t } = require('../../utils/i18n');
const { READONLY_CATALOG_PREVIEW, LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT } = require('../../config');

Page(require('../../utils/page-motion').withMotion({
  data: { item: null, selected: {}, selectedMap: {}, qty: 1, price: 0, unitPrice: 0, readOnly: true, imageError: false },

  _mapOf(sel) {
    const m = {};
    Object.keys(sel || {}).forEach(gid => (sel[gid] || []).forEach(oid => { m[oid] = true; }));
    return m;
  },

  onLoad() {
    require('../../utils/i18n').applyI18n(this);
    const item = app.globalData.curItem;
    if (!item) { wx.navigateBack(); return; }
    const selected = {};
    (item.modifiers || []).forEach(g => {
      if (g.type === 'single' && g.options.length) selected[g.id] = [g.options[0].id];
      else selected[g.id] = [];
    });
    const readOnly = this._isReadOnly(item);
    this.setData({ item, readOnly, selected, selectedMap: this._mapOf(selected) }, this._calc);
  },

  _isReadOnly(item) {
    const draft=!!FORMAL_CHECKOUT && !PAYMENT_PILOT && item && item.draftSelectable===true;
    return !!LOGIN_PILOT || !!READONLY_CATALOG_PREVIEW || !item || (!draft && (item.previewReadonly || item.orderable === false)) || !item.is_available || item.soldOut;
  },
  onImageError() { this.setData({ imageError: true }); },

  onOptionTap(e) {
    const { group, option, type } = e.currentTarget.dataset;
    const sel = { ...this.data.selected };
    if (type === 'single') {
      sel[group] = [option];
    } else {
      const arr = sel[group] ? sel[group].slice() : [];
      const i = arr.indexOf(option);
      if (i >= 0) arr.splice(i, 1); else arr.push(option);
      sel[group] = arr;
    }
    this.setData({ selected: sel, selectedMap: this._mapOf(sel) }, this._calc);
  },

  plus() { if (PAYMENT_PILOT) return; this.setData({ qty: this.data.qty + 1 }, this._calc); },
  minus() { if (this.data.qty > 1) this.setData({ qty: this.data.qty - 1 }, this._calc); },

  _calc() {
    const item = this.data.item; if (!item) return;
    let add = 0;
    (item.modifiers || []).forEach(g => (this.data.selected[g.id] || []).forEach(oid => {
      const o = g.options.find(x => x.id === oid); if (o) add += o.price;
    }));
    const unitPrice = (Math.round(item.price * 100) + Math.round(add * 100)) / 100;
    this.setData({ unitPrice, price: Math.round(unitPrice * 100) * this.data.qty / 100 });
  },

  addCart() {
    const item = this.data.item;
    if (this._isReadOnly(item)) {
      require('../../utils/display-language').toast({ title: t('menu_unpublished'), icon: 'none' });
      return;
    }
    const modifiers = [];
    for (const g of (item.modifiers || [])) {
      const picked = this.data.selected[g.id] || [];
      if (g.required && !picked.length) { wx.showToast({ title: t('sheet_pick') + g.name, icon: 'none' }); return; }
      picked.forEach(oid => {
        const o = g.options.find(x => x.id === oid);
        // groupId 同 pages/menu：下单时靠它认出温度组
        if (o) modifiers.push({ group: g.name, groupId: g.id, optionId: o.id, optionName: o.name, price: o.price });
      });
    }
    const added = cart.add({ menuItemId: item.id, name: item.cn || item.name, cn: item.cn || item.name, basePrice: item.price, img: item.img, modifiers, qty: this.data.qty });
    if (added === false) return;
    require('../../utils/display-language').toast({ title: '已加入', icon: 'success' });
    setTimeout(() => wx.navigateBack(), 500);
  },

  close() { wx.navigateBack(); }
}));
