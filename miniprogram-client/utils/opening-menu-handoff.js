// Session-only navigation state. Never a table receipt or payment permission.
let active=null;
function begin(hint,requestId,token) {
  active=hint && token && /^[A-Za-z0-9_-]{16,64}$/.test(requestId || '')?
    {...hint,requestId,token}:null;
}
function current(hint,token) {
  return active && hint && active.token===token && active.storeId===hint.storeId &&
    active.tableId===hint.tableId && active.at===hint.at?{...active}:null;
}
function clear(reference) {
  if(!reference || active && active.requestId===reference.requestId && active.token===reference.token)active=null;
}
module.exports={begin,current,clear};
