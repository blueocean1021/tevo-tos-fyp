const copy = require('../data/product-copy');

// The workbook describes named recipes, not pure teas or newly published items.
// Match both the observed ID and exact name within this store before using it.
function forProduct(item, storeId) {
  if (storeId !== copy.storeId) return null;
  const entry = copy.products[String(item.id)];
  return entry && entry.name === item.name ? entry : null;
}

module.exports = { forProduct };
