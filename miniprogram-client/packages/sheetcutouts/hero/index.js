const ASSETS = {
  '1024': '/packages/sheetcutouts/assets/1024.png',
  '1025': '/packages/sheetcutouts/assets/1025.png',
  '1026': '/packages/sheetcutouts/assets/1026.png',
  '1027': '/packages/sheetcutouts/assets/1027.png',
  '1028': '/packages/sheetcutouts/assets/1028.png',
  '1029': '/packages/sheetcutouts/assets/1029.png',
  '1030': '/packages/sheetcutouts/assets/1030.png',
  '1031': '/packages/sheetcutouts/assets/1031.png',
  '1032': '/packages/sheetcutouts/assets/1032.png',
  '1033': '/packages/sheetcutouts/assets/1033.png',
  '1034': '/packages/sheetcutouts/assets/1034.png',
  '1035': '/packages/sheetcutouts/assets/1035.png',
  '1036': '/packages/sheetcutouts/assets/1036.png'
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
