// Customer navigation, reviewed against the 25FW booklet and October 14 sale status.
// This projection never changes catalogue IDs, prices, recipes or POS mappings.
const GROUPS = [
  ['tea-specials', '茶特调', 'TEA SPECIALS', 'SPECIALS'],
  ['tap-tap', '啤啤', 'TAP-TAP', 'TAP-TAP'],
  ['brewed-tea', '原叶与风味茶', 'BREWED TEA', 'TEA'],
  ['coffee', '咖啡', 'COFFEE', 'COFFEE'],
  ['water', '水', 'WATER', 'WATER'],
  ['light-food', '轻食', 'LIGHT BITES', 'BITES'],
  ['dessert', '甜点', 'DESSERT', 'DESSERT'],
  ['snacks', '小食', 'SNACKS', 'SNACKS'],
  ['evening', '晚市特调', 'NIGHT LOUNGE', 'NIGHT']
];
const SUBGROUPS = {
  fresh: ['清爽果香', 'REFRESHING'], creative: ['创意风味', 'CREATIVE'],
  rich: ['浓郁醇厚', 'RICH & FULL-BODIED'],
  leaf: ['原叶茶', 'PURE TEA'], flavored: ['风味与草本茶', 'FLAVORED & HERBAL'],
  otherTea: ['其他茶饮', 'OTHER TEA'],
  bagel: ['贝果', 'BAGELS'], sandwich: ['三明治', 'SANDWICHES'],
  focaccia: ['佛卡夏', 'FOCACCIA'], croissant: ['可颂', 'CROISSANTS'],
  washed: ['红料', 'WASHED'], unwashed: ['黑料', 'UNWASHED'], mixed: ['混合', 'MIXED']
};
const SUBORDER = Object.keys(SUBGROUPS);
// Booklet flavor sections are preserved. Seasonal-only entries are classified by
// their confirmed flavor notes: 霜清/龙芽/鹤洞 fresh; 五羊 rich. No stale NEW badge.
const SPECIALS = {
  '1006': ['霜清', 'fresh'], '1018': ['龙芽', 'fresh'], '1016': ['鹤洞', 'fresh'],
  '1022': ['露华秋', 'fresh'], '1086': ['桃夭', 'fresh'],
  '1017': ['玄霜', 'fresh'], '1021': ['凝香', 'fresh'],
  '1023': ['林和', 'creative'], '1087': ['泮塘', 'creative'],
  '1015': ['五羊', 'rich'], '1007': ['落霞', 'rich'], '1008': ['汀梵', 'rich'],
  '1019': ['南屏', 'rich'], '1020': ['雾醒', 'rich']
};
const LEAF = ['茉莉绿茶', '糯香普洱', '冻顶乌龙', '特级大红袍', '生普洱', '西湖龙井'];
const FLAVORED = ['路易波士茶', '可可茶', '英国伯爵茶', '摩洛哥薄荷茶', '德国香料茶', '伊拉克草本茶', '迪拜卡拉克豆蔻茶'];

function destination(item, source) {
  const name = item.cn || item.name;
  const special = SPECIALS[String(item.id)];
  if (special && special[0] === name) return ['tea-specials', special[1]];
  if (source === '咖啡') return ['coffee', ''];
  if (source === '啤啤') return ['tap-tap', ''];
  if (['依云矿泉水', '圣培露苏打水'].includes(name) && source === '纯茶 · 水') return ['water', ''];
  if (source === '纯茶 · 水') return ['brewed-tea', LEAF.includes(name) ? 'leaf' : FLAVORED.includes(name) ? 'flavored' : 'otherTea'];
  if (source === '贝果') return ['light-food', 'bagel'];
  if (source === '三明治') return ['light-food', name.includes('佛卡夏') ? 'focaccia' : 'sandwich'];
  if (source === '可颂') return ['light-food', 'croissant'];
  if (source === '甜点') return ['dessert', ''];
  if (source === '小食') return ['snacks', ''];
  
  return null; // New or unreviewed products remain visible in their source category.
}

function groupCustomerCategories(categories, en) {
  const grouped = new Map();
  const remaining = [];
  categories.forEach(cat => {
    const source = cat.sourceName || cat.name;
    const unmapped = [];
    cat.items.forEach(item => {
      const target = destination(item, source);
      if (!target) { unmapped.push(item); return; }
      const [key, subgroup] = target;
      if (!grouped.has(key)) grouped.set(key, []);
      const tags = [...(item.tags || [])];
      // Carry the existing recommendation separately from the primary category.
      if (source === '招牌') tags.push({ k: 'signature', t: en ? 'Signature' : '招牌' });
      if (source === '主理人推荐') tags.push({ k: 'recommended', t: en ? "Host’s pick" : '主理人推荐' });
      const takeawayNotice = (item.cn || item.name) === '芝士冷盘'
        ? 'unavailable' : key === 'dessert' ? 'discouraged' : '';
      grouped.get(key).push({ item: { ...item, tags, ...(takeawayNotice && { takeawayNotice }) }, subgroup });
    });
    if (unmapped.length) remaining.push({ ...cat, items: unmapped });
  });
  const result = [];
  GROUPS.forEach(([key, cn, english, short]) => {
    const rows = grouped.get(key);
    if (!rows || !rows.length) return;
    rows.sort((a, b) => {
      const rank = x => x.subgroup ? SUBORDER.indexOf(x.subgroup) : SUBORDER.length;
      return rank(a) - rank(b);
    });
    let last;
    const items = rows.map(({ item, subgroup }) => {
      const heading = subgroup && subgroup !== last ? SUBGROUPS[subgroup] : null;
      last = subgroup;
      return { ...item, subcategoryTitle: heading ? heading[en ? 1 : 0] : '',
        subcategorySubtitle: heading ? heading[en ? 0 : 1] : '' };
    });
    result.push({ id: 'cat-' + key, sourceName: cn, name: en ? english : cn,
      en: en ? cn : english, short: en ? short : key === 'brewed-tea' ? '壶装茶' : cn, isNew: false, items });
  });
  return result.concat(remaining);
}

module.exports = { groupCustomerCategories };
