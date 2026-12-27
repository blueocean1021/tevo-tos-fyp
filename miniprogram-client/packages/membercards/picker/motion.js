// Pure keyframes and copy. The caller owns card skins, account state and the landing rectangle.
const themes = ['silver', 'wine', 'gold', 'green', 'blue', 'sand'];
const copy = {
  zh: {
    names: {silver:'珠光银', wine:'玫瑰', gold:'牛皮纸', green:'雏菊绿', blue:'粉蓝', sand:'冰纹'},
    stackTitle:'你的会员卡', tapStack:'轻点卡叠', stackHint:'展开后，挑选你的卡面', unfold:'展开卡叠',
    browse:'选一张会员卡', exchange:'其余卡面需通过消费后获得的积分换取',
    review:'确认选取这张卡吗？', toBack:'轻点卡面，查看背面', toFront:'轻点卡面，返回正面',
    again:'返回重选', accept:'确认选取', preview:'预览', selected:'已选取', options:'可选卡面',
    frontAlt:'会员编号 Tevo', backAlt:'Tevo，积分 0，手机号 123******567',
    reduced:'减弱动态', replay:'重新体验', lang:'语言'
  },
  en: {
    names: {silver:'Pearl Silver', wine:'Rose', gold:'Kraft Paper', green:'Daisy Green', blue:'Powder Blue', sand:'Frost'},
    stackTitle:'Your membership card', tapStack:'Tap the stack', stackHint:'Spread the cards to choose a design.', unfold:'Spread the cards',
    browse:'Choose your card', exchange:'Other card designs can only be redeemed with points earned on purchases.',
    review:'Choose this card?', toBack:'Tap the card to see the back.', toFront:'Tap the card to see the front.',
    again:'Choose again', accept:'Confirm selection', preview:'Preview', selected:'Selected', options:'Card designs',
    frontAlt:'Member number Tevo', backAlt:'Tevo, 0 points, phone 123******567',
    reduced:'Reduce motion', replay:'Replay', lang:'Language'
  }
};
const selectionDuration = 860;
const stages = ['browse', 'picked', 'settle'];
const offsets = [0, .26, 1];
const easings = ['cubic-bezier(.2,.7,.22,1)', 'cubic-bezier(.21,.76,.22,1)', 'linear'];
function pose(stage, index, { angle, chosen, focus, scale }) {
  const selected = index === chosen;
  const a = angle + index * 60;
  const home = 360 * Math.floor((a + 180) / 360);
  const level = themes.length - index;
  let transform, opacity = 1, light = 1, z = level;
  if (stage === 'rise' || stage === 'stack') {
    const rise = stage === 'rise';
    const x = rise ? 0 : (index - 2.5) * 2.3;
    const y = rise ? 190 : -10 + index * 2.8;
    transform = `translate3d(${x}%,${y}%,0) rotateX(${rise ? 62 : 26}deg) rotateZ(${-13 + index * (rise ? .4 : 4.1)}deg) scale(1.76)`;
    opacity = rise ? 0 : 1;
  } else if (stage === 'settle') {
    transform = selected ? `rotateZ(${home}deg) scale(${scale})` : `translate3d(0,110%,-60px) rotateX(48deg) rotateZ(${home - 15}deg) scale(.77)`;
    opacity = selected ? 1 : 0;
    z = selected ? 10 : level;
  } else {
    const picked = stage === 'picked';
    transform = `rotateZ(${a}deg) translate3d(0,${picked && selected ? -76 : -64}%,0) rotateZ(33deg)`;
    if (picked && !selected) light = .45;
    if (picked ? selected : index === focus) z = 10;
  }
  return {transform:'translate(-50%,-50%) '+transform, opacity, filter:`brightness(${light})`, z};
}
function selectionFrames(index, state) {
  return stages.map((stage, i) => {
    const {transform, opacity, filter} = pose(stage, index, state);
    return {transform, opacity, filter, offset:offsets[i], easing:easings[i]};
  });
}
function landingFrames(from, to) {
  const dx = from.left - to.left, dy = from.top - to.top;
  const scale = from.width / to.width;
  return [
    {transform:`translate(${dx}px,${dy}px) scale(${scale})`},
    {transform:`translate(${dx * .66}px,${dy * .66 - 13}px) scale(${1 + (scale - 1) * .66})`,offset:.38},
    {transform:'translate(0,0) scale(1)'}
  ];
}
module.exports = { themes, copy, pose, selectionFrames, selectionDuration, landingFrames };
