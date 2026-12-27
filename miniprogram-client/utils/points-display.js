const { t } = require('./i18n');
function transaction(row) {
  const labels = { earn_order: 'pts_earn', groupon_earn: 'pts_groupon_earn', earn_revoke: 'points_reversed', groupon_revoke: 'pts_groupon_revoke', partial_earn_revoke: 'points_reversed', opening_balance: 'points_opening',
    task_reward: 'points_task', redeem_order: 'pts_voucher_use', redeem_deliver: 'pts_voucher_use', redeem_refund: 'pts_voucher_back',
    lot_expire: 'pts_expired', points_expired: 'pts_expired', debt_auto_recover: 'pts_debt_recover', debt_recovery: 'pts_debt_recover', adjust: 'pts_adjust' };
  const key = row.reason === 'adjust' && typeof row.rule_version === 'string' && row.rule_version.indexOf('vip-meituan') === 0
    ? 'pts_vip_sync' : (labels[row.reason] || 'points_activity');
  return { ...row, label: t(key),
    changeText: (row.change > 0 ? '+' : '') + row.change,
    date: row.created_at.replace('T', ' ').slice(0, 19) };
}
// Optional v1 server contract. Payment/POS status is deliberately not an input.
function orderSummary(summary, orderId, memberId) {
  const unknown = { earn: t('points_earn_unknown'), reversal: t('points_reversal_unknown') };
  if (!summary || summary.schema_version !== 1 || summary.order_id !== orderId ||
      String(summary.member_id) !== String(memberId)) return unknown;
  function phase(p, kind) {
    const prefix = kind === 'earn' ? 'points_earn_' : 'points_reversal_';
    if (!p || !['not_applicable', 'pending', 'processing', 'success', 'failed', 'unknown'].includes(p.status)) return unknown[kind];
    if (p.status === 'success') {
      if (!Number.isSafeInteger(p.points) || p.points <= 0 || !Array.isArray(p.transaction_ids) ||
          !p.transaction_ids.length || p.transaction_ids.some(id => !Number.isSafeInteger(id) || id <= 0) ||
          new Set(p.transaction_ids).size !== p.transaction_ids.length) return unknown[kind];
      return t(prefix + 'success', { n: p.points });
    }
    return t(prefix + p.status);
  }
  return { earn: phase(summary.earn, 'earn'), reversal: phase(summary.reversal, 'reversal') };
}
module.exports = { transaction, orderSummary };
