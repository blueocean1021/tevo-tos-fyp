// Distances use ticket-width units. Both renderers use the same perforation geometry.
(function (root, create) {
  const model = create();
  if (typeof module !== 'undefined' && module.exports) module.exports = model;
  else root.TevoTearMotion = model;
})(typeof window !== 'undefined' ? window : this, function () {
  const limit = value => Math.max(0, Math.min(value, 1));
  const pct = value => Number(value.toFixed(3)) + '%';
  // The two sheets share this irregular edge offset; their fold only opens above the crack tip.
  const peaks = [0,.36,.86,.1,.53,.18,.98,.22,.64,.03,.41,.15,.91,.32,.05,.57,.1];
  const edge = Array.from({ length: 59 }, (_, i) => ({
    y: 5 + i * (90 / 58),
    depth: i === 0 || i === 58 ? 0 : peaks[i % peaks.length]
  }));

  function frame(input) {
    const p = limit(input);
    if (p === 0) return { state: 'rest', progress: 0, css: '', torn: false };
    const tension = limit((p-.03)/.97);
    const section = tension * 12;
    const phase = section % 1;
    // Most travel loads a bridge. Its final fifth advances the crack almost one full tooth.
    const released = .19*Math.min(phase/.74,1) + .81*limit((phase-.74)/.26);
    const rip = p === 1 ? 1 : (Math.floor(section)+released)/12;
    const tip = 5 + 90*rip;
    const broken = edge.filter(point => point.y < tip);
    broken.push({ y: tip, depth: 0 });
    const width = Math.min(.5,p*3);
    const mainEdge = broken.map(({y,depth}) => pct(100-(1-depth)*width/0.72)+' '+pct(y));
    const stubEdge = broken.map(({y,depth}) => pct(depth*width/.28)+' '+pct(y));
    const mainClip = 'polygon(0 0,100% 0,'+mainEdge.join(',')+',100% '+pct(tip)+',100% 100%,0 100%)';
    const cut = p === 1 ? 100 : tip;
    const upperClip = 'polygon(0 0,100% 0,100% '+pct(cut)+',0 '+pct(cut)+','+stubEdge.reverse().join(',')+')';
    const lipOuter = broken.map(({y,depth})=>pct(100-(1-depth)*width/.72)+' '+pct(y));
    const lipInner = broken.map(({y,depth},i)=>pct(100-(1-depth)*width/.72-.25-.16*peaks[(i+3)%peaks.length])+' '+pct(y));
    const coreClip = 'polygon('+lipOuter.concat(lipInner.reverse()).join(',')+')';
    const angle = 1.2 + 5.9*Math.sqrt(p) + .9*Math.sin(phase*Math.PI);
    const css = [
      '--front:'+pct(tip), '--slant:'+(-angle).toFixed(2)+'deg',
      '--tear-main:'+mainClip, '--tear-upper:'+upperClip, '--tear-core:'+coreClip,
      '--fold-width:'+pct(7+4*p), '--tension:'+(p===1?0:.35+.65*phase).toFixed(3),
      '--gap:'+Number((.7+p*.75).toFixed(3))
    ].join(';')+';';
    return { state:p===1?'separated':'opening', progress:p, css, torn:p===1 };
  }

  function travel(width, availableRight) {
    return Math.max(16,Math.min(136,width*.21,availableRight*.88));
  }

  return { frame, travel };
});
