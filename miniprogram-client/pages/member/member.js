const tabNavigation = require('../../utils/tab-navigation');
// Keep existing QR/deep-link routes compatible with the persistent tab shell.
Page({ onLoad() { tabNavigation.switchTab({ url: '/pages/member/member' }); } });
