// 点餐接口 - 菜单
// 联调期：菜单强制走真后端（TOS 后端的 /api/menu），把后端格式转成页面认的结构；
// 只有显式启用 USE_MOCK 才允许失败后退回假数据；正式模式保留真实错误。
const { USE_MOCK, CATALOG_STORE_ID, READONLY_CATALOG_PREVIEW, BASE_URL, LOGIN_PILOT, PAYMENT_PILOT, FORMAL_CHECKOUT } = require('../config');
const { cataloguePath, adaptCatalogue } = require('./store-catalog');
const { request } = require('../utils/request');
const mock = require('../mock/menu');
const { groupCustomerCategories } = require('../utils/menu-taxonomy');

// 2026-10-14: these archived products must not appear in customer menus.
// Keep backend records and order history intact; this is a display exclusion.
const ARCHIVED_PRODUCT_IDS = new Set(['1001', '1002', '1003', '1004', '1005', '1087']);
// Archived product exclusion filter.
const customerVisible = item => !ARCHIVED_PRODUCT_IDS.has(String(item.id)) &&
  (String(item.id) !== '1088' || PAYMENT_PILOT);

// 后端 /api/menu 只给「分类名 → 商品数组」，这里补上左栏简称 / 英文 / NEW / 排序
const CAT_META = {
  '心野': { short: '心野', en: 'WILD AT HEART' },
  '招牌': { short: '招牌', en: 'BEST SELLER' },
  '套餐': { short: '套餐', en: 'SET MENU' },
  '主理人推荐': { short: '推荐', en: 'RECOMMENDATION' },
  '啤啤': { short: '啤啤', en: 'TAP-TAP' },
  '经典': { short: '经典', en: 'TIMELESS' },
  '纯茶 · 水': { short: '纯茶', en: 'PURE TEA & WATER' },
  '特调热饮': { short: '热饮', en: 'HOT SPECIALS' },
  '咖啡': { short: '咖啡', en: 'COFFEE' },
  '贝果': { short: '贝果', en: 'BAGEL' },
  '三明治': { short: '三明治', en: 'SANDWICH' },
  '甜点': { short: '甜点', en: 'DESSERT' },
  '小食': { short: '小食', en: 'SNACK' },
  '茶叶罐装': { short: '茶叶', en: 'TEA TINS' }
};
const CAT_ORDER = Object.keys(CAT_META);

// 温度选项 → 弹层认的规格组。
// 后端 db_service.apply_temperature_options() 其实早就给饮品注了 temperature_options
// （商品自己配了 specifications.temperature 就用它，没配的饮品兜底 ["热","冰"]），
// 这边一直没接，所以弹层里那块是空的、顾客根本选不了冰热（2026-08-07 补）。
// ⚠️ optionId 一律存中文原值：下单时要原样回传给 /cart/add-item 的 temperature，
//    翻成英文就跟后端枚举对不上了。只有显示名走 i18n。
const TEMP_EN = {
  '热': 'Hot', '冰': 'Iced', '常温': 'Room Temp',
  '温': 'Warm', '去冰': 'No Ice', '少冰': 'Less Ice'
};

const MODIFIER_EN = { '温度': 'Temperature', '换奶': 'Milk replacement', '冷': 'Iced',
  '热': 'Hot', '原配方': 'Original recipe', '换燕麦奶': 'Replace with oat milk',
  '浓缩份量': 'Espresso shots', '单份': 'Single', '双份': 'Double' };

function buildModifiers(it, en) {
  // An explicit empty array means a fixed recipe; do not invent hot/iced choices.
  if (Array.isArray(it.modifiers)) {
    return it.modifiers.map(g => ({
      id: String(g.id), name: (en && (g.name_en || MODIFIER_EN[g.name] || require('../utils/format').optionLabel(g.name, true))) || g.name,
      type: g.type === 'multi' ? 'multi' : 'single', required: !!g.required,
      options: (g.options || []).map(o => ({
        id: String(o.id), name: (en && (o.name_en || MODIFIER_EN[o.name] || require('../utils/format').optionLabel(o.name, true))) || o.name, price: Number(o.price || 0)
      }))
    }));
  }
  const temps = Array.isArray(it.temperature_options)
    ? it.temperature_options.filter(Boolean) : [];
  if (temps.length < 2) return [];   // 只有一种就别弹个单选组出来，纯添堵
  return [{
    id: 'temperature',
    name: en ? 'Temperature' : '温度',
    type: 'single',
    required: true,
    options: temps.map(x => ({
      id: String(x),
      name: en ? (TEMP_EN[x] || String(x)) : String(x),
      price: 0                        // 冰热不加价
    }))
  }];
}

// 后端商品 → 页面商品
function mapItem(it, ci, ii, storeId) {
  const editorial = require('../utils/product-copy').forProduct(it, storeId);
  // 风味词：英文模式只用 flavor_keywords_en；后台没录英文的就不显示这行，
  // 绝不在英文菜名底下摆一行中文（2026-07-31 Jack 反馈）
  const _isEnKw = require('../utils/i18n').isEn();
  const rawKw = _isEnKw ? (it.flavor_keywords_en || '') : (it.flavor_keywords || it.desc || '');
  const kw = editorial ? editorial[_isEnKw ? 'en' : 'zh'].desc : rawKw ? String(rawKw).replace(/·/g, ' | ') : '';
  // 2026-10-13：顾客自愿入会，资格取服务端同意记录，成交价由服务端报价核定。
  // 菜单暂只展示原价及参考会员价；登录、绑手机和本地会员标志均不能改价。
  const basePrice = Number(it.price || 0);
  const mp = it.member_price != null ? Number(it.member_price) : 0;
  const hasMember = mp > 0 && mp < basePrice;
  // 英文模式:英文名当主名,中文作副标题(菜单是给顾客看的,主语言要在前)
  const { isEn } = require('../utils/i18n');
  const _en = isEn();
  const cn = it.name;
  const enName = it.name_en || it.en || '';
  const modifiers = buildModifiers(it, _en);
  const portionGroup = modifiers.find(g => g.id === 'size' && g.type === 'single' &&
    g.options.length === 2 && ['half', 'full'].every(id => g.options.some(o => o.id === id)));
  // Display the server's existing portion prices, never infer half-price or alter option IDs.
  const portionOptions = portionGroup ? ['half', 'full'].map(id => {
    const option = portionGroup.options.find(o => o.id === id);
    return { id, label: _en ? (id === 'half' ? 'Half' : 'Full') : (id === 'half' ? '半份' : '一份'),
      price: (Math.round(basePrice * 100) + Math.round(option.price * 100)) / 100 };
  }) : [];
  return {
    id: String(it.id != null ? it.id : (ci + '-' + ii)),
    name: (_en && enName) ? enName : cn,
    name_cn: cn,
    name_en: enName,
    cn: cn,
    en: (_en && enName) ? cn : enName,
    desc: kw,
    localizedCopy: {
      zh: { desc: String(it.flavor_keywords || it.desc || '').replace(/·/g, ' | '),
        story: it.flavor_desc || '', flavorFamily: '', tastingNotes: [], ...(editorial && editorial.zh), modifiers: buildModifiers(it, false) },
      en: { desc: String(it.flavor_keywords_en || '').replace(/·/g, ' | '),
        story: it.flavor_desc_en || '', flavorFamily: '', tastingNotes: [], ...(editorial && editorial.en), modifiers: buildModifiers(it, true) }
    },
    story: editorial ? editorial[_en ? 'en' : 'zh'].story : (_en ? (it.flavor_desc_en || '') : (it.flavor_desc || '')),
    flavorFamily: editorial ? editorial[_en ? 'en' : 'zh'].flavorFamily : '',
    tastingNotes: editorial ? editorial[_en ? 'en' : 'zh'].tastingNotes : [],
    price: basePrice,
    unit: typeof it.unit === 'string' ? it.unit.trim() : '',
    unitLabel: require('../utils/format').unitLabel(it.unit, _en),
    servingVolumeMl: Number.isSafeInteger(it.serving_volume_ml) && it.serving_volume_ml > 0 ? it.serving_volume_ml : null,
    mprice: hasMember ? mp : 0,
    origPrice: null,
    img: it.image_url || it.img || '',
    cardImages: (Array.isArray(it.card_images) ? it.card_images : []).filter(card =>
      card && !card.content_hold && ['menu_card_front', 'menu_card_back'].includes(card.kind) &&
      typeof card.url === 'string' && (/^https:\/\/[^\s/@]+(?:\/|$)/.test(card.url) ||
        (READONLY_CATALOG_PREVIEW && BASE_URL === 'http://127.0.0.1:5205' && card.url.startsWith(BASE_URL + '/')))
    ).map(card => ({ url: card.url, kind: card.kind })),
    tags: [],             // 后端暂无标签
    modifiers,
    portionOptions,
    is_available: PAYMENT_PILOT ? it.is_available === true : it.is_available !== false && it.is_available !== 0,
    previewReadonly: !!LOGIN_PILOT || it.preview_readonly === true,
    // A local basket is not an orderability grant. Keep server flags unchanged.
    draftSelectable: !!FORMAL_CHECKOUT && !LOGIN_PILOT && !PAYMENT_PILOT && !READONLY_CATALOG_PREVIEW && !CATALOG_STORE_ID &&
      Number.isSafeInteger(Number(it.id)) && Number(it.id)>0 && Number(it.id)!==1088 && it.preview_readonly===true &&
      it.is_available!==false && it.is_available!==0 && it.sold_out!==true,
    orderable: !LOGIN_PILOT && it.orderable !== false && it.preview_readonly !== true,
    // 今日沽清：置灰 + 不让加购（店员在后台标的，次日开店重置）
    soldOut: PAYMENT_PILOT ? it.sold_out !== false : it.sold_out === true
  };
}

// {分类名: [商品]} → { categories:[{id,name,en,short,isNew,items}] }
function buildCategories(data, storeId) {
  const _isEn = require('../utils/i18n').isEn();
  const cats = [];
  const names = CAT_ORDER.filter(n => data[n]).concat(
    Object.keys(data).filter(n => !CAT_META[n])   // 后端有、我们没登记的分类，兜底追加
  );
  names.forEach((name, ci) => {
    const meta = CAT_META[name] || { short: name, en: '' };
    // 英文模式左栏简称:整块窄,超过 9 字符就截断(RECOMMENDATION → RECOMM…)
    let enShort = (meta.en || '').split(' ')[0] || name;
    if (enShort.length > 9) enShort = enShort.slice(0, 8) + '…';
    cats.push({
      id: 'cat-' + ci,
      sourceName: name,
      name: _isEn && meta.en ? meta.en : name,
      en: _isEn ? name : (meta.en || ''),
      short: _isEn ? enShort : (meta.short || name),
      isNew: !!meta.isNew,
      items: (data[name] || []).map((it, ii) => mapItem(it, ci, ii, storeId))
    });
  });
  return groupCustomerCategories(cats, _isEn);
}

// 菜单（分类+商品）+ 校验桌码
async function getMenu(tableId) {
  try {
    if (CATALOG_STORE_ID && !READONLY_CATALOG_PREVIEW) throw Error('catalogue-requires-readonly-preview');
    const raw = await request({ url: CATALOG_STORE_ID ? cataloguePath(CATALOG_STORE_ID) : '/api/menu', timeout: 10000 });
    const resp = CATALOG_STORE_ID ? adaptCatalogue(raw, CATALOG_STORE_ID, BASE_URL) : raw;
    if (!resp || resp.success === false || !resp.data || typeof resp.data !== 'object' || Array.isArray(resp.data)) {
      throw new Error('invalid-menu-response');
    }
    // Preserve actual subcategories; root-only products stay in their real root category.
    const data = Object.create(null);
    Object.keys(resp.data).forEach(root => {
      if (!Array.isArray(resp.data[root])) throw new Error('invalid-menu-category');
      resp.data[root].forEach(item => {
        if (!customerVisible(item)) return;
        const name = item.category_name || root;
        (data[name] || (data[name] = [])).push(item);
      });
    });
    const categories = buildCategories(data, resp.store_id);
    if(resp.store_id)require('../utils/product-images').remember(resp.store_id,categories);
    if (PAYMENT_PILOT) {
      const pilot = require('../utils/payment-pilot');
      let enabled = false;
      try { enabled = await pilot.refresh(); } catch (_) { /* Keep the menu browsable but not purchasable. */ }
      const matches = categories.flatMap(c => c.items).filter(it => it.id === '1088');
      categories.forEach(c => c.items.forEach(it => {
        const allow = enabled && pilot.allowed() && matches.length === 1 && pilot.menuItem(it);
        it.orderable = !!allow;
        it.previewReadonly = !allow;
      }));
      return { table: { id: null }, categories, previewReadonly: !categories.some(c => c.items.some(it => it.orderable)) };
    }
    const visibleItems = categories.flatMap(c => c.items);
    return { table: { id: tableId }, categories, previewReadonly: !!LOGIN_PILOT || resp.preview_readonly === true ||
        (visibleItems.length > 0 && visibleItems.every(item => item.previewReadonly)),
      storeId: resp.store_id || null, version: resp.catalog_version || resp.catalog_revision || resp.version || null };
  } catch (e) {
    if (USE_MOCK && !CATALOG_STORE_ID && !PAYMENT_PILOT && !LOGIN_PILOT) {
      const result = await mock.getMenu(tableId);
      const categories = result.categories.map(cat => ({ ...cat,
        items: cat.items.filter(customerVisible)
      })).filter(cat => cat.items.length);
      return { ...result, categories: groupCustomerCategories(categories, require('../utils/i18n').isEn()) };
    }
    throw e;
  }
}

module.exports = { getMenu };
