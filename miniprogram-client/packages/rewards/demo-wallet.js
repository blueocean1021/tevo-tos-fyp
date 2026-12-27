// Local design preview only. A successful issue consumes one edition from that product's deck.
const INITIAL_DEMO_POINTS = 20000;

function demoWallet(products, editions, snapshot = {}) {
  const product = id => products.find(p => p.id === id);
  const owned = (snapshot.owned || []).filter(v => product(v.id) && ['active','used'].includes(v.state))
    .map(v => ({...v, design: editions.includes(v.design) ? v.design : product(v.id).originalDesign || editions[0]}));
  const decks = {};
  let serial = Math.max(0,...owned.map(v => v.n));
  function shuffle(last) {
    const deck = editions.slice();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    if (deck[0] === last) [deck[0], deck[1]] = [deck[1], deck[0]];
    return deck;
  }
  for (const {id} of products) {
    const saved = snapshot.decks?.[id];
    const issued = owned.filter(v => v.id === id);
    const last = issued[issued.length - 1];
    decks[id] = Array.isArray(saved) && saved.length && new Set(saved).size === saved.length &&
      saved.every(x => editions.includes(x)) ? saved.slice() : shuffle(last?.design);
  }
  function balance() { return INITIAL_DEMO_POINTS - owned.reduce((sum,v) => sum + product(v.id).points, 0); }
  function issue(id) {
    if (balance() < product(id).points) return;
    const design = decks[id].shift();
    if (!decks[id].length) decks[id] = shuffle(design);
    const voucher = {n:++serial, id, design, state:'active'};
    owned.push(voucher);
    return voucher;
  }
  function release(n) {
    const index = owned.findIndex(v => v.n === n && v.state === 'active');
    if (index >= 0) owned.splice(index,1);
  }
  return {owned, decks, balance, issue, release};
}
if (typeof module !== 'undefined') module.exports = demoWallet;
