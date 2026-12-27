const { PIXELS } = require('../../utils/member-card-style');

function pixelBackground(text, ink) {
  const cells=[];
  Array.from(text).forEach((letter,i)=>PIXELS[letter].forEach((row,y)=>{
    Array.from(row).forEach((point,x)=>{
      if(point==='1')cells.push('<rect x="'+(i*6+x)+'" y="'+y+'" width="1" height="1"/>');
    });
  }));
  const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+(Array.from(text).length*6-1)+' 7" fill="'+ink+'">'+cells.join('')+'</svg>';
  return 'background-image:url("data:image/svg+xml,'+encodeURIComponent(svg)+'");';
}

function estimateRunEm(run) {
  const chars = Array.from(run.text);
  if (run.bitmap) return (chars.length * 6 - 1) / 7;
  return chars.reduce((sum, ch) => sum + (ch.codePointAt(0) > 0x2e7f ? 1.08 : 0.72), 0);
}

// Keep the original Latin bitmap; other scripts use the multilingual pixel font.
// NFC keeps decomposed accents together when the name is split into runs.
// Decorative SVGs avoid native canvas repainting inside transformed card slots.
Component({
  properties: { text:String, color:{type:String,value:'#161912'}, align:{type:String,value:'center'}, compact:Boolean },
  data: { bitmap:false, background:'', mixedStyle:'', runs:[] },
  observers: {
    'text,color'(text,color) {
      const letters=Array.from((text || '').normalize('NFC'));
      const ink=/^#[0-9a-f]{6}$/i.test(color)?color:'#161912';
      if(letters.length && letters.every(letter=>PIXELS[letter])) {
        this.setData({bitmap:true,background:pixelBackground(text,ink),mixedStyle:'',runs:[]});return;
      }
      const runs=[];
      for(const letter of letters) {
        const bitmap=!!PIXELS[letter],last=runs[runs.length-1];
        if(last && last.bitmap===bitmap)last.text+=letter;
        else runs.push({key:runs.length,bitmap,text:letter});
      }
      for(const run of runs) {
        if(run.bitmap)run.background=pixelBackground(run.text,ink)+'width:'+((Array.from(run.text).length*6-1)/7)+'em;';
      }
      const totalEm = runs.reduce((sum, run) => sum + estimateRunEm(run), 0) + Math.max(0, runs.length - 1) * 0.1;
      const normalScale = totalEm > 17.5 ? Math.max(26 / 34, 17.5 / totalEm) : 1;
      const compactScale = totalEm > 12.5 ? Math.max(18 / 26, 12.5 / totalEm) : 1;
      const mixedStyle = normalScale < 1 || compactScale < 1
        ? '--mixed-scale:' + normalScale.toFixed(3) + ';--compact-scale:' + compactScale.toFixed(3) + ';'
        : '';
      this.setData({bitmap:false,background:'',mixedStyle,runs});
    }
  }
});
