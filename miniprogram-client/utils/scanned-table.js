// Short-lived navigation hint only: never a dining receipt or payment authority.
// Keep the scanned identity across page/login/process returns; every checkout
// still needs fresh authenticated server evidence for the actual dining round.
const config=require('../config');
const key='tevo_scanned_table_v1:'+encodeURIComponent(config.RECOVERY_STORAGE_ORIGIN || config.BASE_URL || '')+':'+encodeURIComponent(config.FORMAL_STORE_ID || '');
let hint=null,loaded=false;
function clear(){hint=null;loaded=true;try{wx.removeStorageSync(key);}catch(_){} }
function valid(r){
  return r && r.version===1 && r.storeId===config.FORMAL_STORE_ID && Number.isSafeInteger(r.tableId) && r.tableId>0 && r.tableId<=2147483647 &&
    typeof r.tableNumber==='string' && /^[^\s\x00-\x1f\x7f]{1,20}$/.test(r.tableNumber) &&
    Number.isFinite(r.at) && r.at<=Date.now() && Date.now()-r.at<4*60*60*1000;
}
function remember(storeId,tableId,tableNumber,{fresh=true}={}){
  const previous=current();
  const at=!fresh && previous && previous.storeId===storeId && previous.tableId===tableId?previous.at:Date.now();
  const next={version:1,storeId,tableId,tableNumber,at};
  if(!valid(next)){clear();return null;}
  hint=next;loaded=true;
  // A failed local write must not grant rights or discard the current scan.
  try{wx.setStorageSync(key,next);}catch(_){}
  return current();
}
function current(){
  if(!loaded){loaded=true;try{hint=wx.getStorageSync(key) || null;}catch(_){hint=null;}}
  if(!valid(hint)){clear();return null;}
  const {storeId,tableId,tableNumber,at}=hint;
  return {storeId,tableId,tableNumber,at};
}
module.exports={remember,current,clear};
