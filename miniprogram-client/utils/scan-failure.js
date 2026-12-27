const navigation = require('./tab-navigation');

// Navigation is presentation only. Never erase durable opening/payment intent.
function home(message,{accountDenied=false}={}) {
  // Keep the originating page alive until the user acknowledges the result.
  // Showing a modal from a navigation success callback can dismiss it mid-render.
  let acknowledged = false;
  wx.hideLoading();
  require('./display-language').modal({
      title: accountDenied ? '账号暂未接入' : '扫码暂未完成',
      content: message + (accountDenied ? '' : '\n请稍后重新扫描桌码；如仍失败，请联系店员。原申请和订单会保留，请勿重复下单或付款。'),
      showCancel: false,
      confirmText: '知道了',
      success: result => {
        if (!result.confirm || acknowledged) return;
        acknowledged = true;
        navigation.switchTab({ url: '/pages/home/home',
          fail: () => wx.reLaunch({ url: '/pages/lounge/lounge?tab=home',
            fail: () => require('./display-language').modal({title:'暂时无法返回首页',content:message+' 请点击左上角返回首页。原申请和订单已保留。',showCancel:false}) }) });
      }
    });
}
module.exports = { home };
