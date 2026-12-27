const styles = require('../../styles.js');
const products = require('../../themes');
const {getLang} = require('../../../../utils/i18n');
const {offerFor} = require('../../locale');

function initialUnitPx() {
  if (typeof wx !== 'undefined' && typeof wx.getWindowInfo === 'function') {
    const w = wx.getWindowInfo().windowWidth || 390;
    return Math.max(2.6, (w - 32) / 100);
  }
  return 3.58;
}

Component({
  properties: {
    design: { type: String, value: 'showprint' },
    productId: String,
    group: String,
    lang: String,
    ticket: Object,
    theme: Object,
    tear: Object,
    torn: Boolean,
    stubOnly: Boolean,
    stubHidden: Boolean,
    stubFocused: Boolean,
    canRedeem: { type: Boolean, value: true },
    stubUnit: { type: Number, value: 0 }
  },
  data: {
    unitPx: initialUnitPx(),
    artLoaded: false
  },
  observers: {
    'ticket, productId, group, lang'() { this.localize(); },
    stubUnit(val) {
      if (val > 0 && Math.abs(this.data.unitPx - val) > 0.02) {
        this.setData({ unitPx: val });
      }
    },
    design(id) {
      const style = styles.find(item => item.id === id);
      this.setData({ designArt: style && style.artImage || '' });
    },
    'theme.paperBg'(color) {
      if (!/^#[0-9a-f]{6}$/i.test(color || '')) return;
      const [r, g, b] = color.slice(1).match(/../g).map(value => parseInt(value, 16));
      this.setData({ darkPaper: .2126 * r + .7152 * g + .0722 * b < 110 });
    }
  },
  lifetimes: {
    attached() {
      this.localize();
      if (this.properties.stubUnit > 0) {
        this.setData({ unitPx: this.properties.stubUnit });
      }
      // Never leave shimmer stuck if image was already cached or fires before binding.
      this._shimmerTimer = setTimeout(() => this.onArtReady(), 360);
    },
    ready() { this.measureWidth(); },
    detached() { clearTimeout(this._shimmerTimer); }
  },
  pageLifetimes: {
    resize() { this.measureWidth(); },
    show() { this.localize(); this.measureWidth(); }
  },
  methods: {
    onStubCancel() {
      this.triggerEvent('stubcancel');
    },
    onStubConfirm() {
      if (!this.properties.canRedeem) return;
      this.triggerEvent('stubconfirm');
    },
    onArtReady() {
      clearTimeout(this._shimmerTimer);
      if (this.data.artLoaded) return;
      this.setData({ artLoaded: true });
      this.triggerEvent('ready');
    },
    localize() {
      const {ticket, productId:id, group, lang} = this.properties;
      if (!ticket || !ticket.productName) return;
      const language = lang || getLang();
      const known = products.find(product => product.id === id);
      const source = {id, group:group || (known && known.group), ticket:{...(known && known.ticket), ...ticket}};
      this.setData({language, face:offerFor(source, language)});
    },
    measureWidth() {
      if (this.properties.stubUnit > 0) return;
      this.createSelectorQuery().select('.voucher').boundingClientRect(rect => {
        const divisor = this.properties.stubOnly ? 28 : 100;
        const next = rect && rect.width > 0 ? rect.width / divisor : 0;
        if (next > 0 && Math.abs(this.data.unitPx - next) > 0.03) {
          this.setData({ unitPx: next });
        }
      }).exec();
    }
  }
});
