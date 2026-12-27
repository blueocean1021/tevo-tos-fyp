// 桌台服务（呼叫加碳/换水/纸巾等）
// 真后端（我们自己新写的 /api/service/*，TOS 后端原仓库没有这块，已补上并部署）：
//   POST /api/service/call        顾客发起一次呼叫，落库 + 广播后厨看板
//   GET  /api/service/call/:id    顾客端轮询：店员是否已读/已处理
const { request } = require('../utils/request');

// 发起一次服务呼叫
function callService(data) {
  return request({
    url: '/api/service/call', method: 'POST',
    data: { table_number: data.table_id, call_type: data.type, note: data.note }
  });
}

// 查这次呼叫的状态（pending/read/done）
function getServiceCall(id) {
  return request({ url: '/api/service/call/' + id });
}

module.exports = { callService, getServiceCall };
