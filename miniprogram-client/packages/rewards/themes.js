// Polished voucher catalog (11 offers: 4 drinks + 7 food, including Blueberry Yogurt Cheesecake).
// Drink vouchers omit cup-count quantity text on the ticket face and captions.
const noQty = {zh: '', en: ''};
const large = {zh: '1 份 · 大份', en: '1 large serving'};
const serving = {zh: '1 份', en: '1 serving'};

function voucher(id, group, nameParts, namePartsEn, points, quantity, inks, plate, sub) {
  const isFood = group === 'food';
  return {
    id, group,
    ticket: {
      productName: nameParts.join(''), nameParts, productNameEn: namePartsEn.join(' '), namePartsEn, points,
      specification: quantity.zh, specificationEn: quantity.en,
      subtitle: sub.zh, subtitleEn: sub.en,
      title: isFood ? '餐食券' : '饮品券',
      artImage: '/packages/rewards/assets/' + plate + '.png', pressImage: '/packages/rewards/assets/press-' + id + '.jpg'
    },
    theme: {
      paperBg: inks[0], inkPrimary: inks[1], inkMuted: inks[2], productImage: '/packages/rewards/assets/' + id + '.png'
    }
  };
}

module.exports = [
  voucher('luoxia', 'drinks', ['落霞'], ['Golden Hours'], 500, noQty,
    ['#F1D8BC', '#543425', 'rgba(84,52,37,.60)'], 'plate-luoxia',
    {zh: '莓茶 · 果香 · 覆盆子', en: 'Vine tea · Fruity · Raspberry'}),
  voucher('tevo', 'drinks', ['汀梵'], ['Tévo'], 500, noQty,
    ['#600000', '#F6E9E6', 'rgba(246,233,230,.58)'], 'theatre',
    {zh: '云南普洱 · 烟熏 · 坚果', en: 'Pu’er · Smoke · Nuts'}),
  voucher('xuanshuang', 'drinks', ['玄霜'], ['Bitter Tonic'], 300, noQty,
    ['#233E43', '#E2EDDB', 'rgba(226,237,219,.61)'], 'plate-xuanshuang',
    {zh: '碳焙铁观音 · 微苦 · 芒果', en: 'Roasted oolong · Mango'}),
  voucher('hedong', 'drinks', ['鹤洞'], ['Crimson Tropic'], 300, noQty,
    ['#E0E7D6', '#234B45', 'rgba(35,75,69,.62)'], 'plate-hedong',
    {zh: '普洱 · 杨梅 · 菠萝', en: 'Pu’er · Bayberry · Pineapple'}),

  voucher('chicken-ciabatta', 'food', ['番茄鸡肉','恰巴塔'], ['Chicken Tomato', 'Sando'], 300, large,
    ['#F3D4BD', '#6A3025', 'rgba(106,48,37,.61)'], 'plate-ciabatta',
    {zh: '1 份 · 大份', en: '1 large serving'}),
  voucher('salami-ciabatta', 'food', ['萨拉米','恰巴塔'], ['Salami Sando'], 350, large,
    ['#E6C4C3', '#5C2838', 'rgba(92,40,56,.62)'], 'plate-ciabatta',
    {zh: '1 份 · 大份', en: '1 large serving'}),
  voucher('veggie-ciabatta', 'food', ['素食','恰巴塔'], ['Labneh Sando'], 300, large,
    ['#D8E1C9', '#334635', 'rgba(51,70,53,.63)'], 'plate-ciabatta',
    {zh: '1 份 · 大份', en: '1 large serving'}),
  voucher('yogurt-cheesecake', 'food', ['草莓酸奶','芝士蛋糕'], ['Strawberry Yogurt', 'Cheesecake'], 200, serving,
    ['#F2E8DE', '#613E49', 'rgba(97,62,73,.62)'], 'plate-cheesecake',
    {zh: '草莓 · 酸奶芝士', en: 'Strawberry · Yogurt cheesecake'}),
  voucher('blueberry-cheesecake', 'food', ['蓝莓酸奶','芝士蛋糕'], ['Blueberry Yogurt', 'Cheesecake'], 200, serving,
    ['#E6E4EE', '#353759', 'rgba(53,55,89,.62)'], 'plate-cheesecake',
    {zh: '蓝莓 · 酸奶芝士', en: 'Blueberry · Yogurt cheesecake'}),
  voucher('grain-bagel', 'food', ['厚抹奶酪','谷物贝果'], ['Seeded Bagel', 'with Cream Cheese'], 200, serving,
    ['#DDCBAD', '#4E392C', 'rgba(78,57,44,.65)'], 'plate-grain-bagel',
    {zh: '1 份', en: '1 serving'}),
  voucher('plain-bagel', 'food', ['厚抹奶酪','经典贝果'], ['NYC Cream Cheese', 'Bagel'], 200, serving,
    ['#F0E4C9', '#51462F', 'rgba(81,70,47,.65)'], 'plate-classic-bagel',
    {zh: '1 份', en: '1 serving'})
];
