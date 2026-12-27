// 订单已从 shell 面板撤走，改为独立页面：点击「订单」跳转进入（无底部任务栏）。
const orders = require('../../features/tabs/orders');
Page({ ...orders, data: { ...orders.data, active: true } });
