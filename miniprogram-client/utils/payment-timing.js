// Anonymous local diagnostics only: never collect order IDs, identity or pay parameters.
// The customer app and the server share only the random trace id. Each side reads
// its own clock and reports that clock's name; never subtract across devices.
const stages=new Set(['scope','entry','confirm','query','prepay','request_payment_call','request_payment_settled']);
const samples=[];
let trace='';
function clock() {
  try {
    const performance=typeof wx!=='undefined' && wx.getPerformance && wx.getPerformance();
    if (performance && typeof performance.now==='function') return {name:'wx-performance',read:()=>performance.now()};
  } catch(_) {}
  // Date.now is not monotonic. The label keeps wall-clock deltas from being
  // compared with the server's monotonic setup/channel segments.
  return {name:'wall-ms',read:()=>Date.now()};
}
function newTrace() {
  let value='';
  for (let index=0;index<4;index++) value+=Math.floor(Math.random()*0x10000).toString(16).padStart(4,'0');
  return value;
}
// One trace per explicit payment attempt; later attempts never reuse it.
function begin() { trace=newTrace();return trace; }
function end() { trace=''; }
function traceId() { return trace; }
function now() { return clock().read(); }
function record(stage,start,ok=true) {
  if(!stages.has(stage))return;
  const source=clock();
  const sample={stage,ms:Math.max(0,Math.round((source.read()-start)*100)/100),ok:ok===true,clock:source.name,trace};
  samples.push(sample);if(samples.length>40)samples.shift();
  console.info('[TOS payment timing]',JSON.stringify(sample));
}
async function measure(stage,run) {
  const start=clock().read();
  try {const value=await run();record(stage,start);return value;}
  catch(error){record(stage,start,false);throw error;}
}
module.exports={record,measure,read:()=>samples.map(x=>({...x})),begin,end,trace:traceId,now};
