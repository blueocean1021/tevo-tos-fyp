// Immutable checkout intent, never an authority for prices or store permissions.
function invalid(message) { throw { orderNotCreated: true, userMessage: message }; }
function itemId(value) {
  if (typeof value === 'string' && /^[1-9][0-9]*$/.test(value)) value = Number(value);
  if (!Number.isSafeInteger(value) || value <= 0) invalid('商品编号无效，请重新选择商品');
  return value;
}
function validate(snapshot) {
  if (!snapshot || Object.keys(snapshot).some(key => !['items', 'table_number', 'note', 'is_takeaway', 'use_points'].includes(key)) ||
      !Array.isArray(snapshot.items) || !snapshot.items.length || typeof snapshot.is_takeaway !== 'boolean' ||
      typeof snapshot.note !== 'string' || snapshot.note.length > 500 || snapshot.use_points !== 0 ||
      !(snapshot.table_number === null || (typeof snapshot.table_number === 'string' && snapshot.table_number.trim())) ||
      (!snapshot.is_takeaway && !snapshot.table_number)) invalid('下单内容不完整，请检查桌号、备注和商品');
  for (const item of snapshot.items) {
    if (!item || Object.keys(item).some(key => !['item_id', 'quantity', 'temperature'].includes(key)) ||
        !Number.isSafeInteger(item.item_id) || item.item_id <= 0 ||
        !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
        !(item.temperature === null || (typeof item.temperature === 'string' && item.temperature.trim()))) {
      invalid('商品数量或规格无效，请重新选择');
    }
  }
  return JSON.parse(JSON.stringify(snapshot));
}
function build(payload) {
  if (payload.use_points != null && payload.use_points !== 0) invalid('当前测试不支持积分抵扣，请关闭积分选项');
  if (!Array.isArray(payload.items) || !payload.items.length) invalid('请先选择商品');
  const snapshot = {
    items: payload.items.map(item => {
      if (!Array.isArray(item.modifiers || [])) invalid('商品规格无效，请重新选择');
      const mods = item.modifiers || [];
      if (mods.length > 1 || mods.some(mod => !mod || mod.groupId !== 'temperature' ||
          typeof mod.optionId !== 'string' || !mod.optionId.trim() || (mod.price != null && mod.price !== 0)) || item.note) {
        invalid('当前测试仅支持温度规格，不支持其他规格、加价或单品备注');
      }
      return { item_id: itemId(item.menu_item_id), quantity: item.qty, temperature: mods.length ? mods[0].optionId : null };
    }),
    table_number: payload.is_takeaway ? null : payload.table_id == null ? null : String(payload.table_id),
    note: payload.note == null ? '' : payload.note,
    is_takeaway: payload.is_takeaway,
    use_points: 0
  };
  return validate(snapshot);
}
module.exports = { build, validate };
