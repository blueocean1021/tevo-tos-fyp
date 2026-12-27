// 菜单 mock —— Tévo Lounge 真实茶单（来自 260410茶单.pdf）
// 价格：原价 price / 会员价 mprice。图片：/images/menu/<code>.jpg
// 规格：签名调饮无规格；纯茶可选「冷泡 / 热萃」。含轻食与烘焙。
const { mockResp } = require('./_util');

// 纯茶冲泡方式
const BREW = {
  id: 'brew', name: '冲泡方式', type: 'single', required: true,
  options: [{ id: 'cold', name: '冷泡', price: 0 }, { id: 'hot', name: '热萃', price: 0 }]
};

// 签名调饮（固定配方、无规格）
function sig(code, name, en, desc, story, price, mprice) {
  return { id: code, name, en, desc, story, price, mprice, img: '/images/menu/' + code + '.jpg', tags: [{ t: '茶特调', k: 'tea' }], is_available: true, modifiers: [] };
}
// 纯茶（按壶，可选冷泡/热萃）
function pure(id, name, en, desc, price, mprice, img) {
  return { id, name, en, desc, story: '纯茶无添加，可选冷泡或热萃。', price, mprice, img, tags: [{ t: '可冷可热', k: 'hot' }], is_available: true, modifiers: [BREW] };
}
// 瓶装水
function water(id, name, en, price, img) {
  return { id, name, en, desc: '', story: '', price, mprice: 0, img, is_available: true, modifiers: [] };
}

// 食品（整份/半份差价）
function sizeMod(full, half) {
  return {
    id: 'size', name: '份量', type: 'single', required: true,
    options: [{ id: 'full', name: '整份 ¥' + full, price: 0 }, { id: 'half', name: '半份 ¥' + half, price: half - full }]
  };
}
function food(id, name, en, desc, price, img, mods) {
  return { id, name, en, desc, story: '', price, mprice: 0, img: '/images/menu/food/' + img + '.jpg', is_available: true, modifiers: mods || [] };
}

// 套餐（占位 · 后续接入美团套餐：origPrice 划线原价，tags 角标）
function combo(id, name, en, desc, price, mprice, orig, img, tags) {
  return { id, name, en, desc, story: '', price, mprice, origPrice: orig, img, tags: tags || [], is_available: true, modifiers: [] };
}

const MENU = {
  table: { id: 'T-08', label: '8 号桌' },
  categories: [
    {
      id: 'cat-wild', name: '心野', en: 'WILD AT HEART', short: '心野', isNew: true,
      items: [
        sig('n5', '番喜', 'Naive Ache', '番茄风味液 | 话梅 | 树莓', '那些因野心而起的阵痛，在尚未熄灭的红晕里。', 58, 48),
        sig('n2', '未满', 'Nascent Bloom', '茉莉山岚 | 白玉兰 | 佛手柑', '藏着一颗想赤脚跑过整片旷野、从不回头的心。', 68, 58),
        sig('n1', '青梧', 'Figged Oasis', '茉莉山岚 | 无花果叶', '在水泥森林的影子里，蓄谋一场绿色的突围。', 58, 48),
        sig('n4', '悠悠', 'Perilla Thaw', '紫苏叶 | 话梅 | 姜', '短暂地走神，是你在城市里偷来的二十分钟旷野。', 68, 58),
        sig('n3', '南枝', 'Ligneous Pulse', '清香铁观音 | 木姜子 | 斑斓', '属于野孩子的原野，在秩序的边缘疯狂生长。', 68, 58)
      ]
    },
    {
      id: 'cat-best', name: '招牌', en: 'BEST SELLER', short: '招牌',
      items: [
        sig('y4', '霜清', 'Grapefruit Spark', '清香铁观音 | 西柚 | 气泡', '清水洗过的玻璃桌反光清冽，果酸与清苦贴着牙面滑过。', 68, 58)
      ]
    },
    {
      // 套餐占位：示例数据，后续替换成美团搬过来的套餐
      id: 'cat-combo', name: '套餐', en: 'SET MENU', short: '套餐',
      items: [
        combo('cb1', '午后双人套餐', 'Afternoon for Two', '招牌茶 2 杯 + 经典贝果 1 份，慢享一个下午。', 138, 128, 162, '/images/menu/y4.jpg', [{ t: '套餐', k: 'hot' }, { t: '省¥24', k: 'save' }]),
        combo('cb2', '一人轻食套餐', 'Solo Light Bite', '招牌茶 1 杯 + 当季甜点 1 份，刚刚好的独处。', 88, 82, 106, '/images/menu/n5.jpg', [{ t: '套餐', k: 'hot' }, { t: '省¥18', k: 'save' }])
      ]
    },
    {
      id: 'cat-rec', name: '主理人推荐', en: 'RECOMMENDATION', short: '推荐',
      items: [
        sig('h3', '落霞', 'Golden Hours', '莓茶 | 果香 | 覆盆子', '烧掉那层伪装之后，覆盆子的烈才是你真心的底色。', 98, 88),
        sig('h4', '汀梵', 'Tévo', '云南普洱 | 烟熏 | 坚果', '她是你心底渴望的片刻清醒，是夜的终章，也是梦的序曲。', 98, 88)
      ]
    },
    {
      id: 'cat-tap', name: '啤啤', en: 'TAP-TAP', short: '啤啤',
      items: [
        sig('p2', '啤啤月光', 'Lunar Drip', '月光白茶 | 柔滑 | 梅子', '台灯把桌面点成一小圈月色，梅子留下一口清亮。', 58, 48),
        sig('p4', '啤啤肉桂', 'Cinnamon Orchard', '特级大红袍 | 肉桂 | 苹果', '一杯把秋天折叠成三层：明，柔，沉。', 58, 48),
        sig('p1', '啤啤普洱', 'Caramel Puer', '糯香普洱 | 绵密 | 焦糖', '木地板、旧沙发、炉火未灭。薄暮的碎片在唇齿之间熔解。', 58, 48),
        sig('p3', '啤啤骨茶', 'Herbal Eclipse', '大红袍 | 厚重 | 肉骨茶', '宣纸上的墨痕，不下火的中药。', 58, 48),
        sig('p5', '啤啤鸳鸯', 'Velvet Yuenyeung', '可可路易波士 | 咖啡 | 丝滑', '像两条并行的温度在杯里贴合，夜被调到最合身的尺寸。', 58, 48),
        sig('p6', '啤啤斑沙', 'Silent Brew', '凉茶 | 回甘 | 冬瓜', '白色毛巾晾在椅背上，耳边响起童年最熟悉的唠叨。', 58, 48)
      ]
    },
    {
      id: 'cat-timeless', name: '经典', en: 'TIMELESS', short: '经典',
      items: [
        sig('w1', '五羊', 'Canton Mocha', '可可路易波士 | 咖啡 | 蓝莓', '清晨叮当的电车驶过，可可与咖啡圆润，蓝莓像一颗轻快的路标。', 58, 48),
        sig('w2', '鹤洞', 'Crimson Tropic', '普洱 | 杨梅 | 菠萝', '热气翻起后的街角有湿漉的果香，天空又亮了一截。', 68, 58),
        sig('y2', '玄霜', 'Bitter Tonic', '碳焙铁观音 | 微苦 | 芒果', '像脱下一件湿透的衬衫，胴体和情绪之间终于裂开一道缝隙。', 58, 48),
        sig('y5', '龙芽', 'Spring Jade', '龙井 | 莳萝 | 气泡', '少许莳萝拂过龙井的嫩甜，气泡把春天举到唇边。', 78, 68),
        sig('h1', '南屏', 'Banana Reverie', '西湖龙井 | 回甘 | 香蕉', '空旷都市黄昏后还挂在空气里的最后一口温热。', 68, 58),
        sig('h2', '雾醒', 'Awakened Fog', '南非红茶 | 酸甜 | 菠萝', '不是奔赴，也不是告白，只是某个夜晚，心跳忽然错了一拍。', 58, 48),
        sig('y3', '凝香', 'Guava Silk', '清香铁观音 | 酸甜 | 芭乐', '傍晚刚下完一场粉红色的雾，空气甜得过头。', 68, 58),
        sig('y1', '露华秋', 'Jasmine Whisperer', '茉莉山岚 | 桂花 | 气泡', '像解开白天的第一颗扣子，从密集日程中偷溜出的第一口自由。', 48, 38),
        sig('w3', '林和', 'Verdant Spell', '生普洱 | 草本 | 罗勒', '小时候跑过的草地和树丛，傍晚从楼下楼梯间上来的熟悉空气。', 68, 58)
      ]
    },
    {
      id: 'cat-pure', name: '纯茶 · 水', en: 'PURE TEA & WATER', short: '纯茶',
      items: [
        pure('pt1', '茉莉绿茶', 'Jasmine Green Tea', '清香茉莉 · 按壶', 58, 48, '/images/menu/c1.jpg'),
        pure('pt2', '糯香普洱', 'Glutinous Pu\'er', '糯香回甘 · 按壶', 58, 48, '/images/menu/c2.jpg'),
        pure('pt3', '冻顶乌龙', 'Dong Ding Oolong', '高山乌龙 · 按壶', 68, 58, '/images/menu/c2.jpg'),
        pure('pt4', '特级大红袍', 'Da Hong Pao', '岩骨花香 · 按壶', 68, 58, '/images/menu/c2.jpg'),
        pure('pt5', '生普洱', 'Raw Pu\'er', '清冽回甘 · 按壶', 78, 68, '/images/menu/c2.jpg'),
        pure('pt6', '西湖龙井', 'Long Jing', '豆香鲜爽 · 按壶', 78, 68, '/images/menu/c1.jpg'),
        pure('pt7', '路易波士茶', 'Rooibos Tea', '南非红灌木 · 按壶', 48, 38, '/images/menu/c2.jpg'),
        pure('pt8', '可可茶', 'Chocolate Tea', '可可香气 · 按壶', 58, 48, '/images/menu/c2.jpg'),
        pure('pt9', '英国伯爵茶', 'Earl Grey', '佛手柑红茶 · 按壶', 68, 58, '/images/menu/c2.jpg'),
        pure('pt10', '摩洛哥薄荷茶', 'Moroccan Mint Tea', '清凉薄荷 · 按壶', 68, 58, '/images/menu/c1.jpg'),
        pure('pt11', '德国香料茶', 'German Spice Tea', '温暖香料 · 按壶', 88, 78, '/images/menu/c2.jpg'),
        pure('pt12', '伊拉克草本茶', 'Iraq Herbal Tea', '草本馥郁 · 按壶', 88, 78, '/images/menu/c2.jpg'),
        pure('pt13', '迪拜卡拉克豆蔻茶', 'Dubai Karak Tea', '豆蔻奶香 · 按壶', 88, 78, '/images/menu/c2.jpg'),
        water('w-evian', '依云矿泉水', 'Evian', 28, '/images/menu/c1.jpg'),
        water('w-pelle', '圣培露苏打水', 'S.Pellegrino', 28, '/images/menu/c1.jpg')
      ]
    },
    {
      id: 'cat-bagel', name: '贝果', en: 'BAGEL', short: '贝果',
      items: [
        food('f-tunabagel', '吞拿鱼经典贝果', 'NYC Classic Tuna Bagel', '经典贝果 · 吞拿鱼', 36, 'tunabagel'),
        food('f-tunaseed', '吞拿鱼谷物贝果', 'Seeded Bagel with Tuna', '谷物贝果 · 吞拿鱼', 39, 'tunaseed'),
        food('f-ccbagel', '厚抹奶酪经典贝果', 'NYC Cream Cheese Bagel', '经典贝果 · 厚抹奶酪', 26, 'ccbagel'),
        food('f-ccseed', '厚抹奶酪谷物贝果', 'Seeded Bagel with Cream Cheese', '谷物贝果 · 厚抹奶酪', 30, 'ccseed')
      ]
    },
    {
      id: 'cat-sando', name: '三明治', en: 'SANDWICH', short: '三明治',
      items: [
        food('f-foca', '烟熏牛肉红椒佛卡夏', 'Smoked Beef & Red Pepper Focaccia', '佛卡夏 · 烟熏牛肉 · 红椒 · 芝麻菜', 78, 'foca', [sizeMod(78, 58)]),
        food('f-chickclub', '烟熏鸡肉简餐三明治', 'Smoked Chicken Club Sando', '烟熏鸡肉 · 简餐三明治', 46, 'chickclub'),
        food('f-tunamelt', '吞拿鱼简餐三明治', 'Tuna Melt', '吞拿鱼 · 热压三明治', 46, 'tunamelt'),
        food('f-morta', '鸡肉莫塔德拉简餐三明治', 'Chicken Mortadella Club Sando', '鸡肉莫塔德拉 · 简餐三明治', 39, 'morta'),
        food('f-pastrami', '帕斯雀芝士黑松露三明治', 'Pastrami Cheese Truffle Sando', '恰巴塔 · 牛肉帕斯雀 · 黑松露', 88, 'pastrami', [sizeMod(88, 68)]),
        food('f-labneh', '拉布尼素食三明治', 'Labneh Sando', '酸面包 · 拉布尼 · 黄瓜 · 薄荷', 58, 'labneh', [sizeMod(58, 38)]),
        food('f-chicktom', '鸡肉番茄三明治', 'Chicken Tomato Sando', '恰巴塔 · 烟熏鸡肉 · 风干番茄', 68, 'chicktom', [sizeMod(68, 48)]),
        food('f-pesto', '青酱鸡肉三明治', 'Chicken Pesto Sando', '恰巴塔 · 烟熏鸡肉 · 青酱', 68, 'pesto', [sizeMod(68, 48)]),
        food('f-beefbacon', '牛肉培根黑松露三明治', 'Beef Bacon Truffle Sando', '恰巴塔 · 牛肉培根 · 黑松露', 88, 'beefbacon', [sizeMod(88, 68)]),
        food('f-salami', '牛肉萨拉米三明治', 'Salami Sando', '恰巴塔 · 牛肉萨拉米 · 香蒜酱', 78, 'salami', [sizeMod(78, 58)])
      ]
    },
    {
      id: 'cat-dessert', name: '甜点', en: 'DESSERT', short: '甜点',
      items: [
        food('f-hztart', '榛果派', 'Hazelnut Tart', '榛果 · 派', 48, 'hztart'),
        food('f-hzbasque', '榛果巴斯克', 'Hazelnut Basque Cheesecake', '榛果 · 巴斯克芝士', 48, 'hzbasque'),
        food('f-strawcheese', '草莓酸奶芝士蛋糕', 'Strawberry Yogurt Cheesecake', '草莓 · 酸奶芝士', 36, 'strawcheese'),
        food('f-bluecheese', '蓝莓酸奶芝士蛋糕', 'Blueberry Yogurt Cheesecake', '蓝莓 · 酸奶芝士', 36, 'bluecheese')
      ]
    },
    {
      id: 'cat-snack', name: '小食', en: 'SNACK', short: '小食',
      items: [
        food('f-cheeseboard', '芝士冷盘', 'Cheese Board', '多款芝士 · 坚果 · 饼干', 128, 'cheeseboard')
      ]
    }
  ]
};

function getMenu(tableId) {
  return mockResp(MENU);
}

module.exports = { getMenu };
