// Adapt existing tab logic to a component without discarding its data on a tab switch.
function asTabPanel(definition) {
  const { data, onLoad, onReady, onUnload, ...methods } = definition;
  return {
    properties: { active: Boolean, foreground: Boolean },
    data: { ...data, pageMotion: '' },
    observers: {
      'active, foreground'() { this._syncVisibility(); }
    },
    lifetimes: {
      attached() {
        this._panelAttached = true;
        if (onLoad) onLoad.call(this, {});
        this._syncVisibility();
      },
      ready() {
        if (onReady) onReady.call(this);
        this.triggerEvent('panelready');
      },
      detached() {
        this._panelAttached = false;
        if (this._panelVisible && this.onHide) this.onHide();
        this._panelVisible = false;
        if (onUnload) onUnload.call(this);
      }
    },
    methods: {
      refreshLanguage() { require('./i18n').applyI18n(this); },
      ...methods,
      _syncVisibility() {
        if (!this._panelAttached) return;
        const visible = !!(this.data.active && this.data.foreground);
        if (visible === !!this._panelVisible) return;
        this._panelVisible = visible;
        if (visible) {
          // The persistent shell animates the whole pane once, not each child.
          if (this.onShow) this.onShow({ refresh: !this.preload });
        } else if (this.onHide) this.onHide();
      },
      _notifyTabBar(update) {
        this.triggerEvent('tabbar', update);
      },
      getTabBar() {
        return { setData: update => this.triggerEvent('tabbar', update) };
      }
    }
  };
}

module.exports = { asTabPanel };
