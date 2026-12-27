const ASSETS = {
  '1043': '/packages/sheetcutouts2/assets/1043.png',
  '1047': '/packages/sheetcutouts2/assets/1047.png',
  '1048': '/packages/sheetcutouts2/assets/1048.png',
  '1049': '/packages/sheetcutouts2/assets/1049.png',
  '1050': '/packages/sheetcutouts2/assets/1050.png',
  '1051': '/packages/sheetcutouts2/assets/1051.png',
  '1052': '/packages/sheetcutouts2/assets/1052.png'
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
