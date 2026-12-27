// Display-only catalogue images and names. Never add these fields to order/price snapshots.
const config=require('../config');
const catalogues=new Map(),pending=new Map(),attempts=new Map();
function key(store){return JSON.stringify([config.BASE_URL,store]);}
function validStore(store){return typeof store==='string' && !!store;}
function remember(store,categories) {
  if(!validStore(store))return;
  const images=new Map(),names=new Map();
  for(const category of categories)for(const item of category.items || []) {
    if(typeof item.img==='string' && /^https:\/\/[^\s/@]+(?:\/|$)/.test(item.img))images.set(String(item.id),item.img);
    if(typeof item.name_cn==='string' && typeof item.name_en==='string' && item.name_en.trim())
      names.set(String(item.id),{original:item.name_cn,english:item.name_en.trim()});
  }
  catalogues.set(key(store),{images,names,at:Date.now()});
}
function get(store,id){const c=validStore(store) && catalogues.get(key(store));return c && c.images.get(String(id)) || '';}
function displayName(item,lang) {
  if(lang!=='en')return item.name;
  if(typeof item.nameEn==='string' && item.nameEn.trim())return item.nameEn.trim();
  const c=validStore(item.storeId) && catalogues.get(key(item.storeId));
  const entry=c && c.names.get(String(item.itemId));
  // A reused SKU or a renamed product must not rewrite a historical receipt.
  return entry && entry.original===item.name?entry.english:item.name;
}
function ensure(store) {
  if(!validStore(store))return Promise.resolve();
  const k=key(store),cached=catalogues.get(k);
  if(cached && Date.now()-cached.at<300000)return Promise.resolve();
  if(pending.has(k))return pending.get(k);
  if(attempts.has(k) && Date.now()-attempts.get(k)<30000)return Promise.resolve();
  attempts.set(k,Date.now());
  const p=Promise.resolve().then(()=>require('../api/menu').getMenu()).then(()=>undefined).catch(()=>undefined).finally(()=>pending.delete(k));
  pending.set(k,p);return p;
}
module.exports={remember,get,ensure,displayName};
