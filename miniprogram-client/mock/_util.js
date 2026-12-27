// 模拟网络延迟，让 mock 行为更接近真接口
function mockResp(data, delay = 280) {
  return new Promise(resolve => setTimeout(() => resolve(data), delay));
}
module.exports = { mockResp };
