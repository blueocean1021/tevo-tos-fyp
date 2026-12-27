// Public table identity for display only; never stores a confirmed dining round.
const config = require('../config');
const { request } = require('../utils/request');
async function read(storeId, tableId) {
  if (!config.FORMAL_CHECKOUT || storeId !== config.FORMAL_STORE_ID ||
      !/^[A-Za-z0-9_-]{1,64}$/.test(storeId || '') ||
      !Number.isSafeInteger(tableId) || tableId < 1 || tableId > 2147483647) throw Error('TABLE_LABEL_INPUT_INVALID');
  const r = await request({ url: '/api/dining/table-label', data: { store_id: storeId, table_id: tableId } });
  if (!r || r.success !== true || r.schema_version !== 1 || r.store_id !== storeId ||
      r.table_id !== tableId || typeof r.table_number !== 'string' ||
      !/^[^\s\x00-\x1f\x7f]{1,20}$/.test(r.table_number)) throw Error('TABLE_LABEL_RESPONSE_INVALID');
  return { tableNumber: r.table_number };
}
module.exports = { read };
