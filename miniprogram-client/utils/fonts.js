// 字体规范：英文优先使用系统内置 Copperplate（iOS/macOS 原生自带，Android 回落至 Cinzel / serif），
// 中文自动回落至思源宋体 Noto Serif SC / Songti SC。
//
// The previous font endpoint returns HTTP 503 JSON, not font files (2026-10-14).
// Use the existing system font stack until a working HTTPS/CORS font host is configured.
const FONT_BASE = require('../config').REMOTE_FONT_BASE || '';

// 先小后大：Cinzel 才 19KB 秒到，中文宋体 ~1MB 放后面慢慢下，不挡下单。
const PIXEL_FONT = { family: 'Tevo Pixel International', file: 'fusion-pixel-12px-proportional-zh_hans.woff', base: '', desc: { style: 'normal', weight: 'normal' } };

const FONTS = [
  { family: 'Cinzel', file: 'Cinzel-400.woff', desc: { style: 'normal', weight: 'normal' } },
  { family: 'Cinzel', file: 'Cinzel-700.woff', desc: { style: 'normal', weight: 'bold' } },
  { family: 'Noto Serif SC', file: 'NotoSerifSC-400.woff', desc: { style: 'normal', weight: 'normal' } }
];

function loadOne(f) {
  return new Promise((resolve) => {
    wx.loadFontFace({
      family: f.family,
      source: `url("${f.base || FONT_BASE}/${f.file}")`,
      desc: f.desc,
      global: true,           // 全局生效，必须在 app.js 里调
      scopes: ['webview', 'native'],
      success: () => resolve(true),
      // 失败不弹错、不拦人：字体没下来就回落到系统字体，界面照样能用
      fail: (e) => {
        console.warn('[font] 加载失败', f.family, f.file, e && e.errMsg);
        resolve(false);
      }
    });
  });
}

// 顺序加载：小的先落地，用户第一眼就能看到品牌字；大的中文字体随后补上。
function loadAll() {
  const fonts = FONT_BASE ? [PIXEL_FONT, ...FONTS] : [PIXEL_FONT];
  return fonts.reduce(
    (chain, f) => chain.then(() => loadOne(f)),
    Promise.resolve()
  ).catch(() => { /* 兜底：任何异常都不该影响启动 */ });
}

module.exports = { loadAll, FONT_BASE };
