// Animate visible content without delaying navigation or moving fixed controls.
// Two equivalent keyframes let cached tab pages replay the entrance on return.
const { LOGIN_PILOT } = require('../config');
function withMotion(definition, blockedInLoginPilot = false) {
  if (LOGIN_PILOT && blockedInLoginPilot) {
    const blocked = { data: {} };
    Object.keys(definition).forEach(key => {
      if (typeof definition[key] === 'function') blocked[key] = () => {};
    });
    blocked.onLoad = () => wx.redirectTo({ url: '/pages/lounge/lounge?tab=menu' });
    // Replace all handlers, including internal payment helpers, before Page registration.
    return blocked;
  }
  const { onShow, onHide } = definition;
  return {
    ...definition,
    data: { ...definition.data, pageMotion: 'page-enter-a' },
    onShow(...args) {
      if (!this._motionVisible) {
        this._motionVisible = true;
        this.setData({ pageMotion: this.data.pageMotion === 'page-enter-a' ? 'page-enter-b' : 'page-enter-a' });
      }
      if (onShow) return onShow.apply(this, args);
    },
    onHide(...args) {
      this._motionVisible = false;
      if (onHide) return onHide.apply(this, args);
    }
  };
}

module.exports = { withMotion };
