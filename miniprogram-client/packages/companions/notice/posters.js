const OSS_NOTICE_BASE =
  '';

const AUTO_ADVANCE_MS = 4000;

const POSTERS = [
  {
    id: 'team-notice',
    src: '/packages/companions/notice/poster.jpg',
    tall: true,
    action: '',
    ariaLabel: 'Tévo 店内团队制作的小程序仍在完善，点餐遇到问题请联系店员。Our mini program is built by the Tévo team. Please ask our team for help if you have trouble ordering.',
    fallbackTitle: '亲手制作，慢慢完善。',
    fallbackZh: '这个小程序由店内伙伴制作，使用时可能遇到小故障。点餐遇到问题，请联系店员。谢谢你的耐心。',
    fallbackEn: 'Our mini program is built by the Tévo team and is still improving. Having trouble ordering? Please ask our team for help. Thank you for your patience.'
  },
  {
    id: 'gentle-reminder',
    src: `${OSS_NOTICE_BASE}/01-gentle-reminder.jpg`,
    tall: false,
    action: '',
    ariaLabel: 'Tévo Lounge 温馨提示：如在店内遇到自称化缘和尚、出家人或各类推销人员，请不予搭理，切勿给钱，第一时间联系现场店员。',
    fallbackTitle: '温馨提示 · 请不予搭理，切勿给钱',
    fallbackZh: '如在店内遇到自称“化缘和尚”、“出家人”或各类“推销人员”，请不予搭理，切勿给钱；如有纠缠或打扰请第一时间联系现场店员。',
    fallbackEn: 'Please do not engage or give money to solicitors inside the lounge. Ask our team right away if you need help.'
  },
  {
    id: 'points-bakery-cakes',
    src: `${OSS_NOTICE_BASE}/02-points-bakery-cakes.jpg`,
    tall: false,
    action: 'shop',
    ariaLabel: 'Tévo Lounge 积分享味：厚抹奶酪谷物贝果 200 积分、素食恰巴塔大份 300 积分、草莓酸奶芝士蛋糕 200 积分、蓝莓酸奶芝士蛋糕 200 积分，点击前往积分商城换券。',
    fallbackTitle: '积分享味 · 烘焙与甜点',
    fallbackZh: '厚抹奶酪谷物贝果 200 积分、素食恰巴塔大份 300 积分、草莓酸奶芝士蛋糕 200 积分、蓝莓酸奶芝士蛋糕 200 积分。点击前往积分商城换券。',
    fallbackEn: 'Redeem points for grain cream cheese bagel, vegetarian ciabatta, and yogurt cheesecakes in the Points Shop.'
  },
  {
    id: 'points-tea-specials',
    src: `${OSS_NOTICE_BASE}/03-points-tea-specials.jpg`,
    tall: false,
    action: 'shop',
    ariaLabel: 'Tévo Lounge 积分享味：落霞 500 积分、鹤洞 300 积分、汀梵 500 积分、玄霜 300 积分，点击前往积分商城换券。',
    fallbackTitle: '积分享味 · 招牌茶特调',
    fallbackZh: '落霞 500 积分、鹤洞 300 积分、汀梵 500 积分、玄霜 300 积分。点击前往积分商城换券。',
    fallbackEn: 'Redeem points for Luoxia, Hedong, Tingfan, and Xuanshuang tea specials in the Points Shop.'
  },
  {
    id: 'points-ciabatta-bagel',
    src: `${OSS_NOTICE_BASE}/04-points-ciabatta-bagel.jpg`,
    tall: false,
    action: 'shop',
    ariaLabel: 'Tévo Lounge 积分享味：番茄鸡肉恰巴塔大份 300 积分、萨拉米恰巴塔大份 350 积分、厚抹奶酪经典贝果 200 积分，点击前往积分商城换券。',
    fallbackTitle: '积分享味 · 恰巴塔与贝果',
    fallbackZh: '番茄鸡肉恰巴塔大份 300 积分、萨拉米恰巴塔大份 350 积分、厚抹奶酪经典贝果 200 积分。点击前往积分商城换券。',
    fallbackEn: 'Redeem points for tomato chicken ciabatta, salami ciabatta, and classic cream cheese bagel in the Points Shop.'
  }
];

module.exports = {
  AUTO_ADVANCE_MS,
  OSS_NOTICE_BASE,
  POSTERS
};
