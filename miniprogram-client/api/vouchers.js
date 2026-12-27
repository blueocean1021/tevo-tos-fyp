const { request } = require('../utils/request');

function summaryFields(r) {
  return {
    availablePoints: typeof r.available_points === 'number' ? r.available_points : undefined,
    heldPoints: typeof r.held_points === 'number' ? r.held_points : undefined,
    debtPoints: typeof r.debt_points === 'number' ? r.debt_points : 0,
    nextExpiry: r.next_expiry && typeof r.next_expiry === 'object' ? r.next_expiry : null,
    expiryBuckets: Array.isArray(r.expiry_buckets) ? r.expiry_buckets : [],
  };
}

async function listVouchers() {
  const r = await request({ url: '/api/shared/points/vouchers', method: 'GET' });
  if (!r || r.success !== true || !Array.isArray(r.vouchers)) {
    throw { userMessage: '暂时无法读取券包' };
  }
  const s = summaryFields(r);
  return {
    vouchers: r.vouchers,
    availablePoints: s.availablePoints !== undefined ? s.availablePoints : null,
    heldPoints: s.heldPoints !== undefined ? s.heldPoints : 0,
    debtPoints: s.debtPoints,
    nextExpiry: s.nextExpiry,
    expiryBuckets: s.expiryBuckets,
  };
}

async function redeemVoucher({ redemptionNo, catalogItemId, designCode }) {
  const r = await request({
    url: '/api/shared/points/vouchers/redeem',
    method: 'POST',
    data: {
      redemption_no: redemptionNo,
      catalog_item_id: catalogItemId,
      ...(designCode ? { design_code: designCode } : {}),
    },
  });
  if (!r || r.success !== true || !r.voucher) {
    throw { userMessage: '积分兑换失败，请稍后重试' };
  }
  return { ...r.voucher, ...summaryFields(r) };
}

async function cancelVoucher(redemptionNo) {
  const r = await request({
    url: '/api/shared/points/vouchers/' + encodeURIComponent(redemptionNo) + '/cancel',
    method: 'POST',
  });
  if (!r || r.success !== true || !r.voucher) {
    throw { userMessage: '退回积分失败，请稍后重试' };
  }
  return { ...r.voucher, ...summaryFields(r) };
}

module.exports = {
  listVouchers,
  redeemVoucher,
  cancelVoucher,
};
