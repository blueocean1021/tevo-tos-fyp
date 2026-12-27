// Strict adapter for the store-scoped, display-only publication API.
function cataloguePath(storeId) {
  if (!/^(tevo-lounge|demo-[ab]|store-[a-f0-9]{32})$/.test(storeId)) throw Error('invalid-catalogue-store');
  return '/api/stores/' + storeId + '/menu';
}

function adaptCatalogue(snapshot, storeId, baseUrl) {
  const path = cataloguePath(storeId);
  if (!snapshot || snapshot.store_id !== storeId) throw Error('catalogue-store-mismatch');
  if (snapshot.mode !== 'connected' || !Array.isArray(snapshot.items)
      || snapshot.total !== snapshot.items.length || typeof snapshot.version !== 'string') throw Error('invalid-catalogue');
  const data = Object.create(null), ids = new Set();
  for (const item of snapshot.items) {
    if (!item || item.store_id !== storeId) throw Error('catalogue-store-mismatch');
    if (!/^[a-f0-9]{32}$/.test(item.id) || ids.has(item.id) || item.status !== 'published'
        || typeof item.name !== 'string' || !item.name.trim() || typeof item.category !== 'string'
        || !item.category.trim() || !Number.isSafeInteger(item.price_cents) || item.price_cents < 0
        || (item.member_price_cents !== null && (!Number.isSafeInteger(item.member_price_cents) || item.member_price_cents < 0))
        || typeof item.sold_out !== 'boolean' || item.orderable !== false) throw Error('invalid-catalogue-item');
    ids.add(item.id);
    let image = '';
    if (item.image_path) {
      if (!/^[a-f0-9]{32}$/.test(item.asset_id) || item.image_path !== path + '/images/' + item.asset_id) throw Error('invalid-catalogue-image');
      image = baseUrl.replace(/\/$/, '') + item.image_path;
    }
    (data[item.category] || (data[item.category] = [])).push({
      id: item.id, store_id: storeId, name: item.name, name_en: item.name_en,
      price: item.price_cents / 100,
      member_price: item.member_price_cents === null ? null : item.member_price_cents / 100,
      category_name: item.category, image_url: image, sold_out: item.sold_out,
      is_available: true, orderable: false, preview_readonly: true,
      pricing_mode: 'display_only', modifiers: []
    });
  }
  return { data, preview_readonly: true, store_id: storeId, version: snapshot.version };
}

module.exports = { cataloguePath, adaptCatalogue };
