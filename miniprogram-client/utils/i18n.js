// 中英双语 · 2026-07-30
//
// 用法（页面里）：
//   const { t, applyI18n } = require('../../utils/i18n');
//   onLoad() { applyI18n(this); }        // 把整份词表塞进 data.t，WXML 里写 {{t.cart_empty}}
//   wx.showToast({ title: t('cart_empty') })   // JS 里直接取
//
// 语言来源：① 用户保存过偏好 → 认它 ② 首次进入默认简体中文
// 首页在持久化页面内更新词表；独立页面仍沿用安全的重新进入路径。
const LANG_KEY = 'tevo_lang';

const DICT = {
  zh: {
    me_card_details: '信息', me_card_balance: '余额', me_card_points: '积分',
    me_card_front: '返回卡面', me_card_view: '查看会员卡背面', me_card_unavailable: '暂不可用',
    me_top_up: '充值', me_personal_info: '个人信息', me_set_name: '设置昵称',
    me_close_profile: '关闭个人信息', me_nickname_label: '昵称', me_avatar_label: '头像设置',
    biz_payment: "付款",
    biz_unpaid: "待付款",
    biz_pending: "处理中",
    biz_failed: "已确认失败",
    biz_closed: "已关闭",
    biz_unknown: "结果待确认",
    biz_review: "门店待核对",
    biz_pos_order: "门店接单",
    biz_not_submitted: "尚未接单",
    biz_accepted: "门店已接单",
    biz_pos_settlement: "门店结账登记",
    biz_not_started: "尚未登记",
    biz_settled: "已登记",
    biz_paid_waiting: "已付款，门店接单待处理",
    biz_refund: "原路退款",
    biz_refund_success: "退款成功",
    biz_refund_pending: "退款待处理",
    biz_refund_processing: "退款处理中",
    biz_refund_failed: "退款失败",
    biz_refund_unknown: "退款结果待确认",
    biz_pos_compensation: "门店退款登记",
    biz_not_required: "无需处理",
    biz_compensated: "已完成",
    biz_refunded_pos_pending: "退款成功，门店账务待处理",
    biz_no_repay: "付款已确认，请勿重复付款。接单进度由门店核对。",
    points_reversed: '退款积分已冲回',
    points_opening: '期初积分',
    points_task: '历史任务积分',
    points_activity: '积分变动',
    points_earn_unknown: '消费积分结果待核对',
    points_earn_pending: '消费积分待处理',
    points_earn_processing: '消费积分处理中',
    points_earn_failed: '消费积分处理失败，请联系门店',
    points_earn_not_applicable: '本单不发放消费积分',
    points_earn_success: '消费积分已到账：{n} 分',
    points_reversal_unknown: '退款积分冲回结果待核对',
    points_reversal_pending: '退款积分待冲回',
    points_reversal_processing: '退款积分冲回处理中',
    points_reversal_failed: '退款积分冲回失败，请联系门店',
    points_reversal_not_applicable: '本单无需冲回积分',
    points_reversal_success: '退款积分已冲回：{n} 分',
    points_title: '积分中心', points_rules: '积分规则', points_balance: 'Tévo 积分', points_soon: '即将开启',
    points_validity: '当年所得积分次年 12 月 31 日 24 点清零',
    points_rules_body: '1. 获取：小程序微信实付及美团团购核销按实付价每满 1 元积 1 分，零头按单舍去，用券抵扣部分不计分。\n2. 换券：兑换即锁定积分，到店出单结台后正式扣分；未用可随时取消退分，单笔订单叠券不限张数。\n3. 清零：当年所得积分统一于次年 12 月 31 日 24:00 清零，保底满 1 年；换出商品券与所用积分最早清零日同步到期。\n4. 退单：退菜按累计净实付重算积分；已用积分退单产生待补扣欠分，新消费积分优先自动抵扣。',
    orders_guest_title: '每一单，都在这里', orders_guest_copy: '登录后查看订单进度与消费记录', orders_login: '登录查看订单',
    me_welcome: '欢迎来到 Tévo', me_guest_copy: '先逛逛，再慢慢选一杯喜欢的。', me_login: '登录 / 注册',
    me_member_id: '账户编号', me_copy_id: '复制编号',
    me_profile_refresh_fail: '资料刷新失败，当前显示上次读取的信息；编号暂不可复制。',
    me_points_refresh_fail: '积分刷新失败，当前显示上次读取的余额。', me_points_load_fail: '积分暂时无法读取，请稍后重试。',
    me_account: '账户与服务', me_settings: '偏好设置', me_records_empty: '还没有消费记录，去点一杯吧',
    me_points_empty: '暂无积分记录', me_recharge_label: '储值与充值', me_guest_hint: '登录后管理个人资料与消费记录',
    // 通用
    confirm: '确定', cancel: '取消', save: '保存', back: '返回', loading: '加载中…',
    done: '完成', retry: '重试', ok: '知道了', all: '全部', yuan: '元',
    net_fail: '网络不给力，请重试', login_first: '请先登录', item_fallback: '商品',

    // 扫码 / 进店
    table_label: '{n} 桌',
    table_unconfirmed: '开台未确认',
    table_unconfirmed_hint: '已识别桌号，尚未确认开台。可以浏览菜单，开台确认后才能提交堂食订单。点击核对桌台。',
    scan_title: '扫桌台码 · 开始点餐',
    scan_manual: '扫不了？手动输入桌号',
    scan_browse: '先看看菜单', scan_browse_sub: '堂食和打包均需扫码下单',
    dine_in: '堂食', dine_takeaway: '打包带走',
    // 外带自提（不扫码 · 独立购物车 · 凭口令取餐）
    takeaway_mode: '外带自提',
    takeaway_toast_away: '外带将单独结算并凭口令取餐，不影响当前同桌购物车',
    takeaway_items_title: '本次外带',
    takeaway_payable: '应付合计',
    takeaway_pay_fail: '支付未完成，已选菜品已保留', takeaway_pay_cancel: '已取消支付，菜品已保留',
    takeaway_empty: '外带购物车是空的', takeaway_quote_fail: '暂时无法核对价格，请稍后重试',
    takeaway_mock_note: '本地 Mock 模式：不会产生真实订单与扣款，用于前端交互联调。',
    takeaway_store_line: '汀梵茶集 · TEA TIME TOGETHER',
    takeaway_refund_label: '退款', takeaway_refund_refunding: '退款中', takeaway_refund_partial: '部分退款',
    takeaway_refund_done: '已退款', takeaway_refund_hint: '如需退款请联系店员',
    takeaway_status_pending_payment: '待支付', takeaway_status_paid: '已支付 · 等待门店接单',
    takeaway_status_making: '制作中', takeaway_status_ready: '请凭口令取餐',
    takeaway_status_pos_review: '出单核对中，请稍候或联系店员',
    takeaway_status_completed: '已完成', takeaway_status_refunded: '已退款', takeaway_status_closed: '已关闭',
    dine_need_table: '堂食要先扫桌台码，不然做好了不知道送哪桌',
    login_guest: '先不登录，直接点餐',

    scan_not_table: '这不是桌台码，请扫桌上的二维码',
    scan_cancelled: '已取消扫码',
    table_input_title: '输入桌号',
    table_input_ph: '桌上的号码，如 101 / 吧1 / 高桌201',
    table_pick_title: '先选一下桌台',
    table_pick_body: '扫桌上的二维码就能带上桌号，饮品会送到你桌上。',
    table_pick_scan: '扫桌台二维码',
    table_pick_manual: '手动输入桌号',
    table_go_scan: '去扫码', table_browse: '再逛逛',
    entering: '正在进店…',
    table_invalid: '桌台码无效，请手动输入桌号',

    // 首页
    home_order: '堂食点单', home_order_sub: '浏览菜单 · 桌边点餐',
    home_orders: '外带自提', home_orders_sub: '凭口令取餐',
    home_member: '券包', home_points: '积分中心', home_rescan: '重新扫码',
    home_recommend: '为你推荐', home_welcome: '欢迎光临',
    recommend_close: '关闭商品卡片', recommend_added: '已加入购物车', recommend_adding: '正在加入…',
    recommend_decrease: '减少数量', recommend_increase: '增加数量',
    recommend_not_added: '暂未加入，请查看购物车状态后再操作。', recommend_add_unknown: '加入结果待确认，请先到购物车查看。',
    join_title: '愿意加入 Tévo 会员吗？', join_welcome: '恭喜加入 Tévo 会员',
    join_card_title: '成为 Tévo 会员', join_card_confirm: '确认加入 Tévo 会员', join_card_invitation: '会员邀请', join_card_welcome: '欢迎加入',
    join_card_benefit_copy: '以商品标注及下单时的报价为准', join_card_phone_hint: '手机号验证通过后完成入会，无需再次确认。', join_card_bind_phone: '同意并绑定手机号',
    join_profile_title: '完善资料（可选）', join_profile_copy: '昵称与手机号可快捷填入；生日请从日历选择。资料不强求，跳过也不影响点餐。',
    join_profile_nick: '昵称', join_profile_nick_ph: '请输入或点击填入昵称',
    join_profile_birthday: '生日（选填）', join_profile_birthday_ph: '选择生日',
    join_profile_phone: '手机号', join_profile_phone_bind: '手机号快捷验证', join_profile_phone_ok: '手机号已授权验证',
    join_profile_save: '保存并继续', join_profile_skip: '跳过，暂不完善', join_profile_save_fail: '资料保存失败，请重试', join_profile_nick_long: '名字最多 20 个字',
    join_card_phone_hint_fresh: '绑定并验证手机号后，还需确认加入会员。', join_card_bind_phone_fresh: '手机号快捷验证',
    join_completing: '正在完成入会…',
    join_card_terms: '会员说明', join_card_view_terms: '查看会员说明', join_card_hide_terms: '收起会员说明', join_card_close: '关闭弹窗', join_card_later: '暂不加入，继续点餐',
    join_card_membership: '会员权益', join_card_handle_later: '稍后处理，继续点餐',
    join_copy: '自愿加入，让每次到店多一份心意。', join_success_copy: '已确认你的会员身份，欢迎继续点餐。',
    join_benefit: '享适用商品的会员价', join_benefit_copy: '会员价适用于标有会员价的商品，实际金额以下单时的报价为准。',
    join_optional: '入会需绑定并验证手机号；不入会也可正常点餐', join_agree: '同意并加入会员', join_later: '暂不加入，继续浏览',
    join_continue: '继续点餐', join_return: '以后也可以在「我的」中加入', join_entry: 'Tévo 会员 · 查看或加入',
    join_loading: '正在确认会员状态…', join_unavailable: '暂时无法连接会员服务，尚不能入会。你可以继续浏览，稍后刷新。', join_refresh_service: '刷新会员服务',
    join_error: '暂时无法确认会员状态，请重试。', join_unknown: '入会结果待确认，请查询状态，无需重复申请。',
    join_changed: '入会说明已更新，请重新查看后确认。', join_revoked: '当前会员状态暂不能自行加入，请联系服务人员。',
    join_check: '重新查询会员状态', join_session: '登录状态已变化，请关闭后重新登录。',
    member_not_joined_title: '尚未加入 Tévo 会员', member_not_joined_copy: '先绑定并验证手机号，再自愿确认入会。',
    member_join_action: '同意并加入会员', member_profile_title: 'Tévo 会员资料', member_active_copy: '你的会员资格已生效，可在这里管理账号资料。',
    member_active_badge: '已生效', member_revoked_copy: '当前会员状态暂不可用，请联系服务人员。', member_status_error: '暂时无法确认会员资格，请稍后重试。',
    phone_account_label: '账号手机号', phone_not_bound: '未绑定', phone_bind_action: '绑定手机号', phone_manage: '管理',
    phone_binding: '正在绑定…', phone_bind_ok: '手机号已绑定', phone_bind_fail: '手机号绑定失败，请重试', phone_bound_elsewhere: '该手机号已绑定其他账号',
    phone_format_invalid: '微信返回的手机号信息不完整，未能绑定。请联系门店服务人员。', phone_service_unavailable: '暂时无法获取微信手机号，尚未完成绑定。请稍后重试。',
    member_bind_join: '绑定手机号，开通会员', member_bind_activate: '补绑激活权益',
    member_phone_required_title: '绑定手机号后激活会员', member_phone_required_copy: '你的入会记录已保留。补绑并验证手机号后恢复会员权益，历史订单与积分记录仍可查看。',
    join_phone_ready: '手机号已验证，请确认入会说明后加入。', join_bound_pending: '手机号已绑定，会员开通结果尚未确认。请重新查询后继续。', join_retry: '查询结果显示尚未入会，请查看当前说明后重新确认。',
    phone_bind_not_completed: '尚未完成手机号授权，会员权益未开通。你可以继续浏览点餐。', phone_bind_unknown: '手机号绑定结果待确认，请先查询状态。', phone_rebind_support: '如需更换手机号，请联系门店服务人员。',
    phone_manage_title: '手机号管理', phone_manage_copy: '当前绑定：{phone}\n如需更换，请联系门店服务人员。',
    home_join: '登录 Tévo', home_join_sub: '查看账户与历史订单',
    me_guest_initial: '客', intro_skip: '轻触跳过',
    svc_hint: '点一下即可呼叫，自动带上你的桌号。服务员看到会标记「已收到」，请稍候。',

    // 菜单
    menu_ai: 'AI 帮你点', menu_ai_en: 'LET AI PICK →',
    menu_service: '桌台服务', menu_service_sub: '加碳 · 换水 · 纸巾 · 叫服务员',
    menu_pick_table: '选桌台 ›',
    menu_search:'搜索菜品', menu_search_placeholder:'搜索菜名、英文名或风味', menu_search_clear:'清空搜索',
    menu_search_empty:'没有找到相关菜品', menu_search_hint:'换个菜名或风味关键词试试。', menu_search_all:'查看全部菜品',
    menu_bind_bar: '绑定手机号，完善账号资料',
    menu_bind_go: '去绑定 ›',
    menu_soldout_today: '今日售罄', menu_soldout: '售罄',
    menu_soldout_toast: '今日已售完',
    menu_scoped_preview_note: '门店菜单联调预览 · 仅供查看，不能下单或支付',
    menu_preview_note: '云数据库只读预览 · 商品未发布，不能下单或支付',
    menu_preview_readonly: '仅供查看', menu_unpublished: '暂不可购买', menu_image_pending: '图片待补', menu_image_retry: '图片加载失败，点击重试', menu_refresh_failed: '菜单更新失败，点击重试',
    menu_card_front: '正面', menu_card_back: '背面',
    menu_spec: '选规格', menu_cart_empty_hint: '先挑几杯吧',
    menu_go_cart: '去结算', menu_items_unit: '件',
    menu_load_fail: '菜单加载失败',
    menu_loading: '正在加载菜单', menu_loading_hint: '稍等一下，正在获取最新菜单。',
    menu_retry: '重新加载菜单', menu_retry_hint: '暂时无法获取菜单，请重试。如仍无法加载，请联系店员。',
    menu_empty: '菜单暂未上架', menu_empty_hint: '暂时没有可展示的商品，请稍后再试或联系店员。',
    menu_pick_hint: '点选上方商品，开始挑选',
    sheet_zoom: '轻触放大', sheet_multi: ' · 可多选',
    sheet_ingredients_label: '风味与介绍：',
    sheet_expand: '展开', sheet_collapse: '收起',
    sheet_qty: '数量', sheet_swipe_more: '上滑查看更多',
    sheet_required: '(必选)', sheet_share: '分享商品',
    sheet_serving_tip: '出品容量约 ',
    sheet_takeaway_discouraged: '不建议外带', sheet_takeaway_unavailable: '不可外带',
    sheet_add: '加入购物车', sheet_pick: '请选择',
    big_tip: '双指放大 · 轻触关闭',
    member_price_tag: '会员',

    // 购物车
    cart_title: '购物车', cart_empty: '购物车还是空的', cart_go_menu: '去点单',
    cart_clear: '清空', cart_clear_confirm: '确定清空购物车？',
    cart_clear_title: '清空购物车', cart_del_title: '删除', cart_del_body: '把这一项从购物车去掉？',
    cart_checkout: '去结算', cart_total: '合计',
    cart_mode_sep: '各点各的', cart_mode_tgt: '一起点一起结',
    cart_mode_tgt_note: '同桌的人加的菜都会进这一张单，谁付都行。别人加了菜这里会自动出现。',
    cart_mode_tgt_on: '已切成一起点：同桌共用这张单',
    cart_mode_sep_on: '已切回各点各的：这张车只有你自己看得到',
    cart_mode_switch_title: '切回各点各的？',
    cart_mode_switch_body: '共享单里的东西会清空（还没下单的）。确定吗？',


    // 结算
    checkout_title: '订单详情', checkout_table: '桌号',
    checkout_coupon: '优惠券', checkout_soon: '敬请期待 ›',
    checkout_points: '积分抵现', checkout_balance: '储值余额',
    checkout_note: '订单备注', checkout_note_ph: '口味、偏好等',
    checkout_note_title: '订单备注', checkout_note_ph2: '口味、偏好、忌口等',
    checkout_pay_wx: '微信支付', checkout_pay_balance: '用余额支付',
    checkout_payable: '应付', checkout_items: '共 {n} 件商品',
    checkout_deducted: '已抵 ¥{n}',
    pts_none: '暂无积分', pts_min_order: '订单满 1 元可用积分',
    pts_min_100: '满 100 分可抵现', pts_fail: '积分获取失败',
    pts_used: '已用 {p} 分抵 ¥{y}', pts_avail: '有 {p} 分，可抵 ¥{y}',
    pts_on: '✓ 已开', pts_use: '使用',
    bal_none: '暂无余额', bal_fail: '余额获取失败',
    bal_not_enough: '余额 ¥{n}，不够本单',
    bal_deduct: '本单从余额扣 {n}', bal_have: '余额 ¥{n}',
    submitting: '提交订单…', paying: '正在唤起支付…', pay_confirming: '确认支付结果…',
    balance_paying: '正在扣款…',
    wallet_pay_button: '余额支付', wallet_pay_unavailable: '余额支付暂未开放',
    wallet_pay_confirm_body: '从钱包余额支付 {n}？', wallet_pay_processing: '正在从余额支付…',
    wallet_pay_wx_close_first: '该订单此前已发起微信支付，请先完成或放弃微信支付，再改用余额支付。',
    wallet_pay_wx_already_paid: '该订单已通过微信支付完成，无需重复支付。',
    wallet_pay_double_charge: '检测到可能重复扣款，订单已保留，请查询原单或联系店员。',
    wallet_pay_order_not_payable: '该订单当前不可用余额支付，请改用微信支付。',
    wallet_pay_insufficient: '余额不足，请改用其他支付方式。',
    wallet_pay_failed: '余额支付失败，请改用其他支付方式。',
    wallet_pay_retry: '网络异常，订单未变化，请重试。',
    pay_cancelled: '已取消支付',
    pay_cancelled_keep: '已取消支付，订单已保留，可再付一次',
    order_fail: '下单失败，请重试',
    no_wx_title: '这个账号付不了款',
    no_wx_body: '当前是手机号登录的账号，没有绑定微信，唤不起微信支付。请到「我的」退出登录，改用「微信一键登录」再下单。',
    cart_empty_toast: '购物车为空',
    login_from_cart: '请先登录（返回购物车登录）',

    // 订单状态
    order_title: '订单详情', order_way: '就餐方式', order_paid: '实付 ',
    order_no: '订单号', order_home: '返回首页',
    order_refund_contact: '如需退单请联系服务人员',
    order_count_pre: '共 ', order_count_suf: ' 件',
    order_earned_pre: '本单获得 ', order_earned_suf: ' 积分',
    step_placed: '已下单', step_making: '制作中', step_serving: '上菜中', step_done: '已完成',
    scan_table_checking: '正在查询桌号…', scan_table_unavailable: '桌号暂未查到', scan_table_retry: '重新查询桌号',
    orders_error_login: '登录已过期，请重新登录查看订单',
    orders_error_disabled: '账号暂不可用，请联系门店',
    orders_error_permission: '当前账号暂无订单查看权限，请联系门店',
    orders_error_network: '网络连接失败，请检查网络后重试',
    orders_error_service: '订单服务暂时不可用，请稍后重试',
    orders_error_browse: '你仍可继续浏览菜单', orders_load_more: '加载更多订单',
    orders_title: '我的订单', orders_empty: '还没有订单',
    st_unpaid: '待支付', st_paid: '已支付', st_preparing: '制作中',
    st_serving: '上菜中', st_served: '已上桌', st_done: '已完成',
    st_cancelled: '已取消', st_refunded: '已退款',

    // 会员
    me_points: 'Tévo 积分', me_guest: '顾客',
    me_records: '消费记录', me_points_detail: '积分明细', me_bind: '账号绑定',
    me_recharge: '会员储值 · 余额 {n}',
    me_coupon: '优惠券', me_level: '会员等级', me_soon: '敬请期待',
    me_logout: '退出登录',
    me_logout_title: '退出登录',
    me_logout_body: '退出后可以换一个账号登录（比如从手机号账号换成微信登录）。',
    me_wechat: '微信', me_phone: '手机号',
    me_bound: '已绑定 ✓', me_bind_wx_phone: '手机号快捷绑定',
    me_bind_ok: '手机号已绑定',
    me_bind_cancel: '已取消授权', me_bind_fail: '授权失败，请重试',
    me_avatar_ok: '头像已更新', me_avatar_uploading: '上传中…', me_avatar_change: '更换头像',
    me_avatar_domain_error: '头像上传暂未开通，请联系门店处理。', me_avatar_domain_toast: '头像上传暂不可用',
    me_avatar_too_large: '照片过大，请选择小于 2 MB 的图片。', me_avatar_format_error: '图片格式不支持，请选择 JPG 或 PNG 图片。',
    me_avatar_unknown: '保存结果待确认，请刷新资料查看。', me_avatar_network_error: '照片未能上传，请检查网络后重试。', me_avatar_session_error: '登录已失效，请重新登录后保存头像。',
    me_profile_ok: '资料已更新', me_nick_ok: '昵称已更新', me_save_fail: '保存失败，请重试',
    me_lang: '语言 / Language',
    me_load_fail: '加载失败',
    pts_earn: '消费得分', pts_groupon_earn: '团购核销得分', pts_redeem: '商品券核销', pts_redeem_back: '退菜退回商品券',
    pts_voucher_use: '商品券核销', pts_voucher_back: '退菜退回商品券', pts_vip_sync: '美团积分同步', pts_expired: '到期清零', pts_debt_recover: '退单欠分自动抵扣',
    pts_revoke: '退款收回', pts_groupon_revoke: '团购退单冲回', pts_adjust: '积分调整',

    // 储值
    rc_balance: '账户余额 · BALANCE',
    rc_paying: '处理中…',
    rc_pending_title: '支付已完成',
    me_mirror_unavailable: '美团镜像余额暂不可用',
    me_points_unavailable: '积分暂不可用',
    me_points_total_note: '积分明细展示小程序消费获得的积分及退款冲回记录。',

    // 登录
    login_account_title: '欢迎来到 Tévo',
    login_register_hint: '首次快捷登录将自动创建账户，无需单独注册。',
    login_browse: '先逛逛菜单',
    login_unavailable: '登录暂未开放',
    login_unavailable_copy: '当前测试版支持浏览菜单，账户与支付服务正在准备中。',
    login_title: '扫码点单 · 即点即享',
    login_wx: '快捷登录 / 注册', login_phone: '手机号登录',
    login_phone_reg: '手机号登录 / 注册',
    login_phone_ph: '请输入手机号', login_code_ph: '验证码',
    login_send_code: '获取验证码', login_resend: '{n}s 后重发',
    login_phone_bad: '请输入正确的手机号', login_code_bad: '请输入验证码',
    login_pilot_hint: '登录内测：可浏览菜单和查看账户，暂不支持下单或其他业务。',
    login_account_disabled: '账号暂不可用，请联系门店',
    login_session_expired: '登录已过期，请重新登录',
    login_code_expired: '登录状态已失效，请重新点击登录',
    login_service_unavailable: '登录服务暂不可用，请稍后重试',
    customer_feature_unavailable: '当前测试阶段尚未开放此功能',
    login_ok: '登录成功', login_fail: '登录失败，请重试',
    login_signin: '登录', login_wx_short: '登录',
    me_bind_both: '微信 · 手机已绑定', me_bind_wx_only: '微信登录 · 未绑手机号',
    me_bind_phone_only: '手机号登录',
    login_popup_title: '登录后开始点餐',
    login_popup_sub: '登录查看账户与历史订单',


    // 本桌已点 / 一起结账
    tt_title: '本桌已点',
    tt_head: '本桌 {n} 件 · 合计 {a}',
    tt_bar: '本桌已点 {n} 件 · {a}',
    tt_mine: '我点的', tt_paid: '已付', tt_unpaid: '未付',
    tt_empty: '这桌还没人点单',
    tt_no_table: '还没选桌台，先扫桌上的二维码',
    tt_go_menu: '去点单',
    tt_unpaid_total: '本桌未付',
    tt_pay: '一起结账 · 我请客 {a}',
    tt_note: '付掉本桌所有还没付的单。想各付各的就别点这里，回购物车自己结自己的那份。',
    tt_confirm_title: '一起结账',
    tt_confirm_body: '你将付掉本桌所有未付的单，共 {a}。确认？',
    tt_confirm_ok: '我来付',
    tt_paid_ok: '买单成功，谢谢！',
    tt_pending_body: '钱已经付出去了，到账确认稍有延迟。下拉刷新看看，10 分钟还没变就叫店员。',
    tt_pay_fail: '买单失败，请重试',
    tt_all_paid: '本桌已全部付清 ✓',

    // 开票
    inv_apply: '开发票',
    inv_pending: '开票申请已提交，店员开好会发给你',
    inv_done: '发票已开 ✓',
    inv_personal: '个人抬头', inv_company: '单位抬头',
    inv_personal_title: '发票抬头（个人）', inv_personal_ph: '填你的名字，或直接写「个人」',
    inv_company_title: '发票抬头（单位）', inv_company_ph: '公司全称，务必和营业执照一致',
    inv_need_title: '抬头不能为空',
    inv_taxno_title: '纳税人识别号', inv_taxno_ph: '18 位统一社会信用代码',
    inv_taxno_bad: '税号位数不对，请核对营业执照',
    inv_ok_title: '已提交',
    inv_ok_body: '店员会尽快开好。开票金额以本单实付为准，抬头就用你刚填的，不会有听错。',
    inv_fail: '提交失败，请重试',
    // 服务呼叫
    svc_title: '桌台服务', svc_notified: '已通知…',
    svc_received: '服务员已收到 ✓', svc_fail: '呼叫失败，请重试',

    // AI
    ai_title: 'AI · 智能调茶师', ai_hi: '想喝点什么？',
    ai_sub: '告诉我口味或心情', ai_input_ph: '说说你想喝什么…',
  },

  en: {
    me_card_details: 'Info', me_card_balance: 'Balance', me_card_points: 'Points',
    me_card_front: 'Back to card', me_card_view: 'View member card details', me_card_unavailable: 'Unavailable',
    me_top_up: 'Top Up', me_personal_info: 'Personal Info', me_set_name: 'Set your name',
    me_close_profile: 'Close personal information', me_nickname_label: 'Nickname', me_avatar_label: 'Profile photo',
    biz_payment: "Payment",
    biz_unpaid: "Awaiting payment",
    biz_pending: "Processing",
    biz_failed: "Failure confirmed",
    biz_closed: "Closed",
    biz_unknown: "Awaiting confirmation",
    biz_review: "Store review needed",
    biz_pos_order: "Store acceptance",
    biz_not_submitted: "Not accepted yet",
    biz_accepted: "Accepted by store",
    biz_pos_settlement: "Store settlement record",
    biz_not_started: "Not recorded yet",
    biz_settled: "Recorded",
    biz_paid_waiting: "Paid · Store acceptance pending",
    biz_refund: "Payment refund",
    biz_refund_success: "Refund successful",
    biz_refund_pending: "Refund pending",
    biz_refund_processing: "Refund processing",
    biz_refund_failed: "Refund failed",
    biz_refund_unknown: "Refund awaiting confirmation",
    biz_pos_compensation: "Store refund record",
    biz_not_required: "Not required",
    biz_compensated: "Completed",
    biz_refunded_pos_pending: "Refund successful · Store record pending",
    biz_no_repay: "Payment confirmed. Please do not pay again. The store will verify acceptance.",
    points_reversed: 'Refund points reversed',
    points_opening: 'Opening balance',
    points_task: 'Historical task points',
    points_activity: 'Points activity',
    points_earn_unknown: 'Purchase points awaiting confirmation',
    points_earn_pending: 'Purchase points pending',
    points_earn_processing: 'Purchase points processing',
    points_earn_failed: 'Purchase points failed; contact the store',
    points_earn_not_applicable: 'No purchase points for this order',
    points_earn_success: 'Purchase points credited: {n}',
    points_reversal_unknown: 'Refund points awaiting confirmation',
    points_reversal_pending: 'Refund points reversal pending',
    points_reversal_processing: 'Refund points reversal processing',
    points_reversal_failed: 'Refund points reversal failed; contact the store',
    points_reversal_not_applicable: 'No points reversal required',
    points_reversal_success: 'Refund points reversed: {n}',
    points_title: 'Points center', points_rules: 'Rules', points_balance: 'Tévo points', points_soon: 'Coming soon',
    points_validity: 'Points earned each year clear Dec 31 of the next year',
    points_rules_body: '1. Earn: 1 pt per whole ¥1 paid via WeChat or Meituan groupon buy price. Voucher discounts earn 0 pts.\n2. Vouchers: Redeeming holds points; deduction posts once POS completes. Cancel unused vouchers anytime; no stacking cap.\n3. Clearing: Points earned in a year clear at 24:00 on Dec 31 of the next year. Voucher expiry matches the earliest clearing date of its points.\n4. Refunds: Reversed by net paid amount. Post-redemption shortfalls become refund debt auto-offset by future earns.',
    orders_guest_title: 'Your orders, all here', orders_guest_copy: 'Sign in to view order progress and past visits', orders_login: 'Sign in to view orders',
    me_welcome: 'Welcome to Tévo', me_guest_copy: 'Take your time. Find your next favourite.', me_login: 'Sign in / Register',
    me_member_id: 'Account ID', me_copy_id: 'Copy ID',
    me_profile_refresh_fail: 'Profile refresh failed. Previous details are shown; ID copying is temporarily unavailable.',
    me_points_refresh_fail: 'Points refresh failed. The last retrieved balance is shown.', me_points_load_fail: 'Points could not be loaded. Please try again.',
    me_account: 'Account & services', me_settings: 'Preferences', me_records_empty: 'No visits yet. Find something you love.',
    me_points_empty: 'No points activity yet', me_recharge_label: 'Balance & top-up', me_guest_hint: 'Sign in to manage your profile and view past orders',
    confirm: 'OK', cancel: 'Cancel', save: 'Save', back: 'Back', loading: 'Loading…',
    done: 'Done', retry: 'Retry', ok: 'Got it', all: 'All', yuan: 'CNY',
    net_fail: 'Network error, please try again', login_first: 'Please sign in first', item_fallback: 'Item',

    table_label: 'Table {n}',
    table_unconfirmed: 'Opening unconfirmed',
    table_unconfirmed_hint: 'Table code identified; opening is not confirmed. You can browse the menu. Dine-in orders require confirmation. Tap to check your table.',
    scan_title: 'Scan Table Code · Start Ordering',
    scan_manual: "Can't scan? Enter table number",
    scan_browse: "Just browse the menu", scan_browse_sub: 'Scan to order for dine-in or takeaway',
    dine_in: 'Dine in', dine_takeaway: 'Takeaway',
    // Takeaway without scanning · own cart · pick up with a code
    takeaway_mode: 'Takeaway',
    takeaway_toast_away: 'Takeaway is settled separately with a pickup code. Your table cart is not affected.',
    takeaway_items_title: 'Your takeaway',
    takeaway_payable: 'Total due',
    takeaway_pay_fail: 'Payment was not completed. Your items are kept.', takeaway_pay_cancel: 'Payment cancelled. Your items are kept.',
    takeaway_empty: 'Your takeaway cart is empty', takeaway_quote_fail: 'Unable to check the price. Please try again.',
    takeaway_mock_note: 'Local mock mode: no real order or charge is created. For frontend testing only.',
    takeaway_store_line: 'TÉVO LOUNGE · TEA TIME TOGETHER',
    takeaway_refund_label: 'Refund', takeaway_refund_refunding: 'Refunding', takeaway_refund_partial: 'Partially refunded',
    takeaway_refund_done: 'Refunded', takeaway_refund_hint: 'Please contact the bar staff for refunds',
    takeaway_status_pending_payment: 'Awaiting payment', takeaway_status_paid: 'Paid · Waiting for the store',
    takeaway_status_making: 'In preparation', takeaway_status_ready: 'Ready · Pick up with code',
    takeaway_status_pos_review: 'Checking order at counter, please wait or ask staff',
    takeaway_status_completed: 'Completed', takeaway_status_refunded: 'Refunded', takeaway_status_closed: 'Closed',
    dine_need_table: 'Scan your table code first — otherwise we will not know where to bring it',
    login_guest: 'Skip for now, start ordering',

    scan_not_table: 'Not a table code — please scan the QR code on your table',
    scan_cancelled: 'Scan cancelled',
    table_input_title: 'Enter Table Number',
    table_input_ph: 'The number on your table, e.g. 101',
    table_pick_title: 'Choose your table first',
    table_pick_body: 'Scan the QR code on your table so we know where to serve you.',
    table_pick_scan: 'Scan table QR code',
    table_pick_manual: 'Enter table number',
    table_go_scan: 'Scan', table_browse: 'Keep browsing',
    entering: 'Entering…',
    table_invalid: 'Invalid table code — please enter the number',

    home_order: 'Dine-In Order', home_order_sub: 'Browse menu · Order at table',
    home_orders: 'Takeaway', home_orders_sub: 'Pick up with a code',
    home_member: 'Vouchers', home_points: 'Points', home_rescan: 'Scan Again',
    home_recommend: 'For You', home_welcome: 'Welcome',
    recommend_close: 'Close product card', recommend_added: 'Added to cart', recommend_adding: 'Adding…',
    recommend_decrease: 'Decrease quantity', recommend_increase: 'Increase quantity',
    recommend_not_added: 'Not added. Please check your cart before continuing.', recommend_add_unknown: 'Result not confirmed. Please check your cart first.',
    join_title: 'Join Tévo membership?', join_welcome: 'Welcome to Tévo membership',
    join_card_title: 'Become a Tévo member', join_card_confirm: 'Confirm your membership', join_card_invitation: 'Member invitation', join_card_welcome: 'Welcome',
    join_card_benefit_copy: 'See marked items and your final order quote.', join_card_phone_hint: 'Membership completes after your phone is verified.', join_card_bind_phone: 'Agree & link phone',
    join_profile_title: 'Complete your profile (optional)', join_profile_copy: 'Your nickname and phone can be filled in one tap; pick your birthday from the calendar. You may skip all of this and order right away.',
    join_profile_nick: 'Nickname', join_profile_nick_ph: 'Enter or tap to fill in nickname',
    join_profile_birthday: 'Birthday (optional)', join_profile_birthday_ph: 'Pick a date',
    join_profile_phone: 'Phone', join_profile_phone_bind: 'Quick phone verification', join_profile_phone_ok: 'Phone authorized & verified',
    join_profile_save: 'Save and continue', join_profile_skip: 'Skip for now', join_profile_save_fail: 'Could not save. Please try again.', join_profile_nick_long: 'Use up to 20 characters',
    join_card_phone_hint_fresh: 'After verifying your phone, confirm to join membership.', join_card_bind_phone_fresh: 'Quick phone verification',
    join_completing: 'Completing membership…',
    join_card_terms: 'Membership terms', join_card_view_terms: 'View membership terms', join_card_hide_terms: 'Hide membership terms', join_card_close: 'Close dialog', join_card_later: 'Not now · Continue to menu',
    join_card_membership: 'Member benefits', join_card_handle_later: 'Handle later · Continue to menu',
    join_copy: 'A little more to enjoy on every visit.', join_success_copy: 'Your membership is confirmed. Continue exploring the menu.',
    join_benefit: 'Member prices on eligible items', join_benefit_copy: 'Member prices apply to marked items. Your confirmed order quote determines the amount payable.',
    join_optional: 'Membership requires a verified phone. You can order without joining.', join_agree: 'Agree and join', join_later: 'Not now · Keep browsing',
    join_continue: 'Continue to menu', join_return: 'You can join later from My Account', join_entry: 'Tévo membership · View or join',
    join_loading: 'Checking your membership…', join_unavailable: 'Membership is currently unavailable. Keep browsing and refresh later.', join_refresh_service: 'Refresh membership service',
    join_error: 'Unable to check membership. Please try again.', join_unknown: 'Enrollment result is pending. Check your status instead of applying again.',
    join_changed: 'The membership terms changed. Please review them before confirming.', join_revoked: 'Please contact our staff about your membership status.',
    join_check: 'Check membership status', join_session: 'Your session changed. Close this window and sign in again.',
    member_not_joined_title: 'Not a Tévo member yet', member_not_joined_copy: 'Verify your phone, then choose whether to join.',
    member_join_action: 'Review and join', member_profile_title: 'Tévo membership profile', member_active_copy: 'Your membership is active. Manage account details here.',
    member_active_badge: 'Active', member_revoked_copy: 'This membership is unavailable. Please contact our team.', member_status_error: 'We cannot confirm your membership right now. Try again later.',
    phone_account_label: 'Account phone', phone_not_bound: 'Not linked', phone_bind_action: 'Link phone', phone_manage: 'Manage',
    phone_binding: 'Linking…', phone_bind_ok: 'Phone linked', phone_bind_fail: 'Could not link phone. Try again.', phone_bound_elsewhere: 'That phone is linked to another account',
    phone_format_invalid: 'WeChat returned incomplete phone details. Your phone was not linked. Please contact our team.', phone_service_unavailable: 'WeChat phone service is temporarily unavailable. Your phone was not linked. Please try later.',
    member_bind_join: 'Link phone to join', member_bind_activate: 'Link to activate',
    member_phone_required_title: 'Verify your phone to activate', member_phone_required_copy: 'Your enrollment is preserved. Verify your phone to restore benefits. Past orders and points history remain available.',
    join_phone_ready: 'Phone verified. Review the terms and confirm to join.', join_bound_pending: 'Phone linked, but membership is not yet confirmed. Check your status to continue.', join_retry: 'The latest status shows no enrollment. Review the current terms and confirm to try again.',
    phone_bind_not_completed: 'Phone authorization was not completed. Benefits are not active. You can still browse and order.', phone_bind_unknown: 'Phone linking result is pending. Check your status first.', phone_rebind_support: 'Please contact our team to change your phone number.',
    phone_manage_title: 'Manage phone', phone_manage_copy: 'Linked phone: {phone}\nContact the store team if you need to change it.',
    home_join: 'Sign in to Tévo', home_join_sub: 'Your account and order history',
    me_guest_initial: 'G', intro_skip: 'Tap to skip',
    svc_hint: 'One tap sends your table number to our staff. You will see "received" once they pick it up.',

    menu_ai: 'Let AI pick', menu_ai_en: 'LET AI PICK →',
    menu_service: 'Table Service', menu_service_sub: 'Coal · Water · Tissue · Call staff',
    menu_pick_table: 'Pick table ›',
    menu_search:'Search menu', menu_search_placeholder:'Name or flavour', menu_search_clear:'Clear search',
    menu_search_empty:'No matching dishes', menu_search_hint:'Try another name or flavour.', menu_search_all:'View all dishes',
    menu_bind_bar: 'Link your phone to complete your profile',
    menu_bind_go: 'Link now ›',
    menu_soldout_today: 'Sold out today', menu_soldout: 'Sold out',
    menu_soldout_toast: 'Sold out today',
    menu_scoped_preview_note: 'Store catalogue test preview · Ordering and payment disabled.',
    menu_preview_note: 'Read-only cloud catalogue · Not published. Ordering and payment disabled.',
    menu_preview_readonly: 'View only', menu_unpublished: 'Not available', menu_image_pending: 'Image pending', menu_image_retry: 'Image unavailable. Tap to retry', menu_refresh_failed: 'Menu refresh failed. Tap to retry',
    menu_card_front: 'Front', menu_card_back: 'Back',
    menu_spec: 'Options', menu_cart_empty_hint: 'Pick something you like',
    menu_go_cart: 'Checkout', menu_items_unit: 'item(s)',
    menu_load_fail: 'Failed to load menu',
    menu_loading: 'Loading menu', menu_loading_hint: 'Getting the latest menu. One moment, please.',
    menu_retry: 'Reload menu', menu_retry_hint: 'The menu is unavailable right now. Please retry or ask our staff for help.',
    menu_empty: 'No items yet', menu_empty_hint: 'Please check again later or ask our staff for help.',
    menu_pick_hint: 'Tap an item above to start',
    sheet_zoom: 'Tap to zoom', sheet_multi: ' · multiple',
    sheet_ingredients_label: 'Tasting Notes:',
    sheet_expand: 'More', sheet_collapse: 'Less',
    sheet_qty: 'Quantity', sheet_swipe_more: 'Swipe up for more',
    sheet_required: '(Required)', sheet_share: 'Share product',
    sheet_serving_tip: 'Serving volume: ',
    sheet_takeaway_discouraged: 'Takeaway not recommended', sheet_takeaway_unavailable: 'Dine-in only',
    sheet_add: 'Add to cart', sheet_pick: 'Please choose',
    big_tip: 'Pinch to zoom · Tap to close',
    member_price_tag: 'Member',

    cart_title: 'Cart', cart_empty: 'Your cart is empty', cart_go_menu: 'Browse menu',
    cart_clear: 'Clear', cart_clear_confirm: 'Clear the cart?',
    cart_clear_title: 'Clear cart', cart_del_title: 'Remove', cart_del_body: 'Take this item out of the cart?',
    cart_checkout: 'Checkout', cart_total: 'Total',
    cart_mode_sep: 'Separate', cart_mode_tgt: 'Order together',
    cart_mode_tgt_note: "Everyone at this table adds to this one order — anyone can pay. Items others add show up here automatically.",
    cart_mode_tgt_on: 'Ordering together — this table shares one cart',
    cart_mode_sep_on: 'Back to separate — this cart is only yours',
    cart_mode_switch_title: 'Switch back to separate?',
    cart_mode_switch_body: 'The shared cart will be emptied (nothing has been ordered yet). Continue?',


    checkout_title: 'Order Details', checkout_table: 'Table',
    checkout_coupon: 'Coupon', checkout_soon: 'Coming soon ›',
    checkout_points: 'Use points', checkout_balance: 'Stored balance',
    checkout_note: 'Order note', checkout_note_ph: 'Taste, preference…',
    checkout_note_title: 'Order Note', checkout_note_ph2: 'Taste, preference, allergies…',
    checkout_pay_wx: 'WeChat Pay', checkout_pay_balance: 'Pay with balance',
    checkout_payable: 'Total', checkout_items: '{n} item(s)',
    checkout_deducted: '−¥{n}',
    pts_none: 'No points yet', pts_min_order: 'Points apply on orders over ¥1',
    pts_min_100: '100 points minimum', pts_fail: "Couldn't load points",
    pts_used: '{p} pts → ¥{y} off', pts_avail: '{p} pts · up to ¥{y} off',
    pts_on: '✓ On', pts_use: 'Use',
    bal_none: 'No balance', bal_fail: "Couldn't load balance",
    bal_not_enough: '¥{n} balance — not enough',
    bal_deduct: '{n} from balance', bal_have: 'Balance ¥{n}',
    submitting: 'Placing order…', paying: 'Opening WeChat Pay…', pay_confirming: 'Confirming…',
    balance_paying: 'Processing…',
    wallet_pay_button: 'Pay with balance', wallet_pay_unavailable: 'Balance payment is not available yet',
    wallet_pay_confirm_body: 'Pay {n} from your wallet balance?', wallet_pay_processing: 'Paying with balance…',
    wallet_pay_wx_close_first: 'This order already started WeChat Pay. Finish or cancel WeChat Pay first, then try balance payment.',
    wallet_pay_wx_already_paid: 'This order is already paid via WeChat Pay. No need to pay again.',
    wallet_pay_double_charge: 'A possible duplicate charge was detected. Your order is kept; check it or contact our team.',
    wallet_pay_order_not_payable: 'This order cannot be paid by balance right now. Use WeChat Pay instead.',
    wallet_pay_insufficient: 'Insufficient balance. Use another payment method.',
    wallet_pay_failed: 'Balance payment failed. Use another payment method.',
    wallet_pay_retry: 'Network issue. Your order is unchanged; please try again.',
    pay_cancelled: 'Payment cancelled',
    pay_cancelled_keep: 'Payment cancelled — your order is saved, you can pay again',
    order_fail: 'Order failed, please try again',
    no_wx_title: "This account can't pay",
    no_wx_body: 'You signed in with a phone number, which has no WeChat linked, so WeChat Pay cannot open. Please sign out in "Me" and use "Sign in with WeChat".',
    cart_empty_toast: 'Your cart is empty',
    login_from_cart: 'Please sign in (go back to cart)',

    order_title: 'Order Details', order_way: 'Dine in', order_paid: 'Paid ',
    order_no: 'Order', order_home: 'Back to home',
    order_refund_contact: 'For cancellations or refunds, please contact our staff.',
    order_count_pre: '', order_count_suf: ' item(s)',
    order_earned_pre: 'Earned ', order_earned_suf: ' points',
    step_placed: 'Placed', step_making: 'Preparing', step_serving: 'Serving', step_done: 'Completed',
    scan_table_checking: 'Looking up table…', scan_table_unavailable: 'Table number unavailable', scan_table_retry: 'Retry table lookup',
    orders_error_login: 'Your session has expired. Sign in to view orders.',
    orders_error_disabled: 'Your account is unavailable. Please contact the store.',
    orders_error_permission: 'This account cannot view orders. Please contact the store.',
    orders_error_network: 'Connection failed. Check your network and try again.',
    orders_error_service: 'Orders are temporarily unavailable. Please try again later.',
    orders_error_browse: 'You can still browse the menu.', orders_load_more: 'Load more orders',
    orders_title: 'My Orders', orders_empty: 'No orders yet',
    st_unpaid: 'Unpaid', st_paid: 'Paid', st_preparing: 'Preparing',
    st_serving: 'Serving', st_served: 'Served', st_done: 'Completed',
    st_cancelled: 'Cancelled', st_refunded: 'Refunded',

    me_points: 'TÉVO POINTS', me_guest: 'Guest',
    me_records: 'Purchase history', me_points_detail: 'Points history', me_bind: 'Account',
    me_recharge: 'Stored value · Balance {n}',
    me_coupon: 'Coupons', me_level: 'Membership tier', me_soon: 'Coming soon',
    me_logout: 'Sign out',
    me_logout_title: 'Sign out',
    me_logout_body: 'You can sign in with another account afterwards.',
    me_wechat: 'WeChat', me_phone: 'Phone',
    me_bound: 'Linked ✓', me_bind_wx_phone: 'Link phone',
    me_bind_ok: 'Phone linked',
    me_bind_cancel: 'Authorization cancelled', me_bind_fail: 'Authorization failed, please retry',
    me_avatar_ok: 'Avatar updated', me_avatar_uploading: 'Uploading…', me_avatar_change: 'Change avatar',
    me_avatar_domain_error: 'Avatar uploads are unavailable. Please contact our staff.', me_avatar_domain_toast: 'Upload unavailable',
    me_avatar_too_large: 'Choose a photo smaller than 2 MB.', me_avatar_format_error: 'Unsupported image. Please choose a JPG or PNG photo.',
    me_avatar_unknown: 'Save result unconfirmed. Refresh your profile to check.', me_avatar_network_error: 'Photo upload failed. Check your connection and try again.', me_avatar_session_error: 'Please sign in again before saving your avatar.',
    me_profile_ok: 'Profile updated', me_nick_ok: 'Name updated', me_save_fail: 'Save failed, please retry',
    me_lang: 'Language',
    me_load_fail: 'Failed to load',
    pts_earn: 'Earned', pts_groupon_earn: 'Groupon earned', pts_redeem: 'Voucher redeemed', pts_redeem_back: 'Voucher returned',
    pts_voucher_use: 'Voucher redeemed', pts_voucher_back: 'Voucher returned', pts_vip_sync: 'Meituan points sync', pts_expired: 'Points expired', pts_debt_recover: 'Refund debt offset',
    pts_revoke: 'Revoked on refund', pts_groupon_revoke: 'Groupon refund reversed', pts_adjust: 'Adjustment',

    rc_paying: 'Processing…',
    rc_pending_title: 'Payment completed',
    me_mirror_unavailable: 'Meituan mirror balance unavailable',
    me_points_unavailable: 'Points temporarily unavailable',
    me_points_total_note: 'Your points history shows mini program purchases and refund reversals.',

    login_account_title: 'Welcome to Tévo',
    login_register_hint: 'Your first sign-in creates an account. No separate registration needed.',
    login_browse: 'Browse the menu',
    login_unavailable: 'Sign-in not available yet',
    login_unavailable_copy: 'Browse the menu in this test version. Accounts and payments are being prepared.',
    login_title: 'Scan · Order · Enjoy',
    login_wx: 'Quick Sign in / Register', login_phone: 'Sign in with phone',
    login_phone_reg: 'Phone sign in / Sign up',
    login_phone_ph: 'Phone number', login_code_ph: 'Verification code',
    login_send_code: 'Get code', login_resend: 'Resend in {n}s',
    login_phone_bad: 'Please enter a valid phone number', login_code_bad: 'Please enter the code',
    login_pilot_hint: 'Sign-in test: browse the menu and view your account. Other services are unavailable.',
    login_account_disabled: 'Account unavailable. Please contact the store.',
    login_session_expired: 'Session expired. Please sign in again.',
    login_code_expired: 'Sign-in expired. Tap sign in again.',
    login_service_unavailable: 'Sign-in service unavailable. Please try again later.',
    customer_feature_unavailable: 'This feature is not available in this test phase.',
    login_ok: 'Signed in', login_fail: 'Sign in failed, please retry',
    login_signin: 'Sign in', login_wx_short: 'Sign in',
    me_bind_both: 'WeChat · Phone linked', me_bind_wx_only: 'WeChat · Phone not linked',
    me_bind_phone_only: 'Phone sign-in',
    login_popup_title: 'Sign in to order',
    login_popup_sub: 'Your account and order history',


    tt_title: 'Table order',
    tt_head: '{n} items · {a} total',
    tt_bar: 'Table order: {n} items · {a}',
    tt_mine: 'mine', tt_paid: 'paid', tt_unpaid: 'unpaid',
    tt_empty: 'Nothing ordered at this table yet',
    tt_no_table: 'No table selected — scan the QR code on your table',
    tt_go_menu: 'Order now',
    tt_unpaid_total: 'Unpaid at this table',
    tt_pay: "Pay for everyone · {a}",
    tt_note: "This pays every unpaid order at this table. Going Dutch? Skip this and settle your own cart instead.",
    tt_confirm_title: 'Pay for the table',
    tt_confirm_body: "You're about to pay every unpaid order at this table — {a} in total. Confirm?",
    tt_confirm_ok: "I'll pay",
    tt_paid_ok: 'Paid — thank you!',
    tt_pending_body: 'Your payment went through; confirmation is just a little slow. Pull down to refresh; if it still looks unpaid after 10 minutes, ask a server.',
    tt_pay_fail: 'Payment failed, please try again',
    tt_all_paid: 'Everything at this table is paid ✓',

    inv_apply: 'Request invoice',
    inv_pending: 'Requested — staff will issue it and send it to you',
    inv_done: 'Invoice issued ✓',
    inv_personal: 'Individual', inv_company: 'Company',
    inv_personal_title: 'Invoice title (individual)', inv_personal_ph: 'Your name',
    inv_company_title: 'Invoice title (company)', inv_company_ph: 'Full registered company name',
    inv_need_title: 'Title cannot be empty',
    inv_taxno_title: 'Tax ID', inv_taxno_ph: '18-digit unified social credit code',
    inv_taxno_bad: "That tax ID length looks wrong — check the business licence",
    inv_ok_title: 'Submitted',
    inv_ok_body: 'Staff will issue it shortly. The amount matches what you paid, and the title is exactly what you typed — nothing gets misheard.',
    inv_fail: 'Could not submit, please try again',
    svc_title: 'Table Service', svc_notified: 'Notifying…',
    svc_received: 'Staff notified ✓', svc_fail: 'Request failed, please retry',

    ai_title: 'AI · Tea Sommelier', ai_hi: 'What are you in the mood for?',
    ai_sub: 'Tell me a flavour or a mood', ai_input_ph: 'Tell me what you fancy…',
  }
};

// 当前语言：认已保存偏好；没有有效偏好时默认简体中文。
// ⚠️ 每次都读 storage，不缓存模块变量：reLaunch 不会重启 JS 引擎，
// 缓存了的话切完语言还是老词表（2026-07-30 实测踩过）。
function getLang() {
  try {
    return wx.getStorageSync(LANG_KEY) === 'en' ? 'en' : 'zh';
  } catch (e) { return 'zh'; }
}

function isEn() { return getLang() === 'en'; }

// 取一条文案；{n} 这类占位用第二个参数替换
function t(key, vars) {
  const table = DICT[getLang()] || DICT.zh;
  let s = table[key] != null ? table[key] : (DICT.zh[key] != null ? DICT.zh[key] : key);
  if (vars) Object.keys(vars).forEach(k => { s = s.replace('{' + k + '}', vars[k]); });
  return s;
}

// 把整份词表塞进页面 data.t，WXML 里直接 {{t.xxx}}
function applyI18n(page) {
  page.setData({ t: DICT[getLang()] || DICT.zh, lang: getLang() });
  // A tab panel is a component, not a native page; keep the lounge title Tévo.
  const titles = {
    'pages/login/login':['登录','Sign in'], 'pages/cart/cart':['购物车','Cart'],
    'pages/checkout/checkout':['确认订单','Order confirmation'],
    'pages/checkout-formal/checkout-formal':['订单','Orders'],
    'pages/tabletab/tabletab':['本桌已点','Table orders'],
    'pages/menu/menu':['点单','Menu'], 'pages/member/member':['我的','Membership'],
    'pages/orders/orders':['订单','Orders'], 'pages/agreement/agreement':['用户服务协议','Terms of Service'],
    'pages/service/service':['桌台服务','Table service']
  };
  const title = titles[page.route];
  if (title && wx.setNavigationBarTitle) wx.setNavigationBarTitle({ title: title[getLang()==='en'?1:0] });
}

// Only one language navigation may be in flight, including the existing
// non-animated settings entry. A repeated request shares its result.
let languageChange = null;

// 切换语言：存本地 + 重建当前页面（保证所有页面都换掉）。
// backTo 传页面路径可指定重启后落在哪（如扫码页切完还留在扫码页）；
// 不传就回当前页，当前页拿不到才退回菜单。失败保留原偏好，不清业务数据。
function setLang(lang, backTo) {
  if (lang !== 'zh' && lang !== 'en') return Promise.resolve({ ok: false });
  if (languageChange) return languageChange.lang === lang ? languageChange.promise : Promise.resolve({ ok: false });
  const operation = { lang, promise: null };
  languageChange = operation;
  operation.promise = new Promise(resolve => {
    let previousLang, previousTable, previousAppTable, localizedAppTable, app;
    let wroteLang = false, wroteTable = false, finished = false;
    const finish = ok => {
      if (finished) return;
      finished = true;
      if (!ok) {
        if (wroteLang) {
          try {
            if (previousLang == null || previousLang === '') wx.removeStorageSync(LANG_KEY);
            else wx.setStorageSync(LANG_KEY, previousLang);
          } catch (e) { /* Storage may remain unavailable; do not throw into callers. */ }
        }
        if (wroteTable) {
          try { wx.setStorageSync('tevo_table', previousTable); }
          catch (e) { /* Leave login, carts and payment records untouched. */ }
        }
        if (app && app.globalData && app.globalData.table === localizedAppTable) app.globalData.table = previousAppTable;
      }
      if (languageChange === operation) languageChange = null;
      resolve({ ok });
    };
    try {
      previousLang = wx.getStorageSync(LANG_KEY);
      if (lang === (previousLang === 'en' ? 'en' : 'zh')) { finish(true); return; }
      previousTable = wx.getStorageSync('tevo_table');
      app = typeof getApp === 'function' ? getApp() : null;
      previousAppTable = app && app.globalData && app.globalData.table;
      wroteLang = true;
      wx.setStorageSync(LANG_KEY, lang);
      // Only translate labels. Never copy a legacy stored table over a current
      // in-memory table identity or round when rebuilding the page.
      if (previousTable && previousTable.id) {
        wroteTable = true;
        wx.setStorageSync('tevo_table', { ...previousTable, label: DICT[lang].table_label.replace('{n}', previousTable.id) });
      }
      if (previousAppTable && previousAppTable.id) {
        localizedAppTable = { ...previousAppTable, label: DICT[lang].table_label.replace('{n}', previousAppTable.id) };
        app.globalData.table = localizedAppTable;
      }
      let url = backTo;
      if (!url && typeof getCurrentPages === 'function') {
        try {
          const stack = getCurrentPages();
          const cur = stack.length ? stack[stack.length - 1] : null;
          // Do not replay a scan scene. The scanner passes its safe resume URL.
          if (cur && cur.route) {
            // Keep the home shell mounted beneath the animal transition. Other
            // tabs already refresh their localized presentation on next show.
            if (cur.route === 'pages/lounge/lounge' && cur.data.activeTab === 'home' && cur.refreshLanguage) {
              Promise.resolve(cur.refreshLanguage()).then(() => finish(true), () => finish(false));
              return;
            }
            url = '/' + cur.route;
            if (cur.route === 'pages/lounge/lounge') url += '?tab=' + cur.data.activeTab;
          }
        } catch (e) { /* Preserve the existing menu fallback when route lookup is unavailable. */ }
      }
      wx.reLaunch({ url: url || '/pages/menu/menu', success: () => finish(true), fail: () => finish(false) });
    } catch (e) { finish(false); }
  });
  return operation.promise;
}

// 订单里的菜名：英文模式优先后端补的 name_en，没有就退回中文（宁可中文也别空白）
function dishName(it) {
  if (!it) return '';
  const cn = it.name || it.item_name || '';
  if (isEn() && it.name_en) return it.name_en;
  return cn;
}

module.exports = { t, getLang, setLang, isEn, applyI18n, dishName, DICT };
