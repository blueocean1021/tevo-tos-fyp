// A QR code identifies a requested table, never a confirmed dining round.
function parse(raw, depth=0) {
  if (typeof raw!=='string' || !raw || raw.length>2048 || depth>1) return null;
  try {
    let query=raw.includes('?')?raw.slice(raw.indexOf('?')+1):raw;
    query=query.split('#')[0];
    if (!query.includes('=')) query=decodeURIComponent(query);
    const values={};
    for (const pair of query.split('&')) {
      const eq=pair.indexOf('=');if(eq<0)continue;
      const key=decodeURIComponent(pair.slice(0,eq)),value=decodeURIComponent(pair.slice(eq+1));
      if(!['i','t','table','scene','label'].includes(key))continue;
      if(Object.prototype.hasOwnProperty.call(values,key))return null;
      values[key]=value;
    }
    const ids=['i','t','table'].filter(k=>values[k]!==undefined);
    if(values.scene!==undefined)return ids.length?null:parse(values.scene,depth+1);
    if(ids.length!==1)return null;
    const k=ids[0],id=values[k];
    if(k==='i')return /^[1-9][0-9]*$/.test(id) && Number.isSafeInteger(Number(id))?{tableId:Number(id)}:null;
    if(!id || id.length>20 || /[\s\x00-\x1f&=?#]/.test(id))return null;
    return {tableNumber:id};
  } catch (_) { return null; }
}
module.exports={parse};
