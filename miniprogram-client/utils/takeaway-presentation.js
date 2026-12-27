// 外带订单 → 小票视图模型（只用于展示，不参与下单与金额核定）。
const { unitLabel } = require('./format');
const time = require('./order-time');

const STATUS_KEYS = {
  awaiting_payment: 'takeaway_status_pending_payment',
  pending_payment: 'takeaway_status_pending_payment',
  paid: 'takeaway_status_paid',
  preparing: 'takeaway_status_making',
  making: 'takeaway_status_making',
  ready: 'takeaway_status_ready',
  completed: 'takeaway_status_ready',
  pos_review_required: 'takeaway_status_pos_review',
  refunded: 'takeaway_status_refunded',
  cancelled: 'takeaway_status_closed',
  closed: 'takeaway_status_closed'
};

// 退款只由门店在 POS 操作，这里仅把后端给的状态翻成文案。
const REFUND_KEYS = {
  refunding: 'takeaway_refund_refunding',
  partial_refunded: 'takeaway_refund_partial',
  refunded: 'takeaway_refund_done'
};

function fenText(fen) {
  return '¥' + (Number(fen || 0) / 100).toFixed(2);
}

function optionsText(options, en) {
  return (options || []).map(option => {
    const label = option.label || option.option_name || '';
    if (!label) return '';
    const group = option.group || option.group_name || '';
    if (!group) return label;
    return group + (en ? ': ' : '：') + label;
  }).filter(Boolean).join(' / ');
}

function statusKey(order) {
  const status = order && order.pickup_status;
  if (status && STATUS_KEYS[status]) return STATUS_KEYS[status];
  if (order && (order.payment_status === 'refunded' || order.refund_status === 'refunded')) return STATUS_KEYS.refunded;
  if (order && (order.status === 'cancelled' || order.status === 'closed')) return STATUS_KEYS.closed;
  if (order && order.payment_status === 'paid') {
    return order.status === 'completed' ? STATUS_KEYS.completed : STATUS_KEYS.preparing;
  }
  return STATUS_KEYS.pending_payment;
}

function view(order, en) {
  if (!order || !order.order_id) return null;
  const items = (order.items || []).map((item, index) => ({
    key: String(item.key != null ? item.key : index),
    name: item.name || (en ? 'Item' : '商品'),
    qty: Number(item.quantity || item.qty || 1),
    unit: unitLabel(item.unit, !!en),
    options: optionsText(item.selected_options, !!en),
    unitPrice: fenText(item.unit_fen != null ? item.unit_fen : item.unit_price_cents),
    lineTotal: fenText(item.line_total_cents)
  }));
  const subtotalFen = (order.items || []).reduce((sum, item) => sum + (Number(item.line_total_cents) || 0), 0);
  const createdText = time.display(order.created_at) || '';
  const paidText = time.display(order.payment_time) || '';
  const pickupCode = order.pickup_blessing || order.pickup_code || '';
  return {
    id: order.order_id,
    orderId: order.order_id,
    pickupCode,
    pickupCodeEn: order.pickup_code_en || '',
    pickupPoem: order.pickup_poem || '',
    status: order.pickup_status || '',
    statusKey: statusKey(order),
    isReady: order.pickup_status === 'ready' || order.pickup_status === 'completed',
    isPaid: order.payment_status === 'paid' || order.payment_status === 'refunded',
    createdText,
    paidText,
    note: order.note || '',
    refundStatus: order.refund_status || '',
    refundKey: REFUND_KEYS[order.refund_status] || '',
    refundLines: (order.refund_lines || []).map((line, index) => ({
      key: String(index),
      name: line.name || '',
      qty: Number(line.quantity || 0),
      amount: fenText(line.amount_fen)
    })),
    items,
    count: items.reduce((sum, item) => sum + item.qty, 0),
    packagingFen: Number(order.packaging_fen || 0),
    packagingText: fenText(order.packaging_fen),
    subtotalText: fenText(subtotalFen),
    totalText: fenText(order.total_fen)
  };
}

module.exports = { view, fenText, optionsText, statusKey };
