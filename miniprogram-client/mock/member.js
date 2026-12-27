// 会员 mock：积分、昵称、消费记录、积分流水。全部只读。
const { mockResp } = require('./_util');

function getProfile() {
  return mockResp({
    nickname: 'Dico',
    avatar: '',
    points: 1280,
    balance: 168.5,        // 储值余额（mock；真账务在TOS 后端后端）
    openid: 'mock-openid-xxxx',
    phone: '138****8888',
    wx_bound: true,
    phone_bound: true
  });
}

function getRecords() {
  return mockResp([
    { id: 'TEVO0998', date: '2026-05-30 14:22', amount: 46, summary: '茉莉初雪 ×1、黑糖鹿丸 ×1', status: '已完成' },
    { id: 'TEVO0991', date: '2026-05-28 16:05', amount: 18, summary: '伯爵鲜奶茶 ×1', status: '已完成' },
    { id: 'TEVO0975', date: '2026-05-25 11:40', amount: 40, summary: '原味舒芙蕾 ×1、冷萃茉莉绿 ×1', status: '已完成' }
  ]);
}

function getPoints() {
  return mockResp([
    { id: 'p1', date: '2026-05-30 14:22', change: 46, reason: '消费 · TEVO0998' },
    { id: 'p2', date: '2026-05-28 16:05', change: 18, reason: '消费 · TEVO0991' },
    { id: 'p3', date: '2026-05-25 11:40', change: 40, reason: '消费 · TEVO0975' },
    { id: 'p4', date: '2026-05-20 10:00', change: 100, reason: '新人注册奖励' }
  ]);
}

module.exports = { getProfile, getRecords, getPoints };
