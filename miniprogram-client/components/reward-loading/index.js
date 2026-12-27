Component({
  properties: { sheet: Boolean, lang: String },
  methods: {
    stop() {},
    close() { this.triggerEvent('close'); }
  }
});
