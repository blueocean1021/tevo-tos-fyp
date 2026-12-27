const ASSETS = {
  '1091': '/packages/sheetcutouts3/assets/1091.png',
  '1092': '/packages/sheetcutouts3/assets/1092.png',
  '1093': '/packages/sheetcutouts3/assets/1093.png',
  '1094': '/packages/sheetcutouts3/assets/1094.png',
  '1095': '/packages/sheetcutouts3/assets/1095.png',
  '1096': '/packages/sheetcutouts3/assets/1096.png'
};

Component({
  properties: {
    skuId: { type: String, value: '' },
    zoom: { type: Boolean, value: false }
  },
  data: { src: '' },
  observers: {
    skuId(id) {
      this.setData({ src: ASSETS[String(id || '')] || '' });
    }
  },
  methods: {
    onLoad() {
      const asset = ASSETS[String(this.data.skuId || '')] || '';
      this.triggerEvent('cutoutload', { skuId: this.data.skuId, asset });
    },
    onError() {
      const asset = ASSETS[String(this.data.skuId || '')] || '';
      this.triggerEvent('cutouterror', { skuId: this.data.skuId, asset });
    },
    onTap() {
      this.triggerEvent('cutouttap');
    }
  }
});
