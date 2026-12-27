// 展示用格式化工具（前端只为展示，下单金额以服务端返回为准）
function yuan(n) {
  const v = Number(n) || 0;
  return '¥' + v.toFixed(2);
}

// 把一条购物车项的已选规格拼成一行文字，如「七分糖 / 少冰 / 加珍珠」
function modifierText(modifiers) {
  if (!modifiers || !modifiers.length) return '';
  return modifiers.map(m => m.optionName).join(' / ');
}

// Display only: keep server unit and option IDs unchanged in order payloads.
function unitLabel(unit, english) {
  const raw = typeof unit === 'string' ? unit.trim() : '';
  if (!english) return raw;
  return ({ '杯': 'cup', '份': 'portion', '半份': 'half portion', '一份': 'full portion',
    '壶': 'pot', '瓶': 'bottle', '罐': 'can', '个': 'piece', '片': 'slice',
    '块': 'piece', '套': 'set', '碗': 'bowl', '盘': 'plate', '包': 'pack' })[raw] || raw;
}

// Translate display text only; preserve price suffixes and unknown product names.
function optionLabel(value, english) {
  if (!english || !value) return value;
  const labels = { '冲泡方式':'Brewing method', '冷泡':'Cold brew', '热萃':'Hot brew',
    '份量':'Portion', '分量':'Portion', '整份':'Full portion', '一份':'Full portion',
    '半份':'Half portion', '温度':'Temperature', '常温':'Room temperature',
    '换燕麦奶':'Replace with oat milk', '原配方':'Original recipe', '换奶':'Milk replacement',
    '少冰':'Less ice', '去冰':'No ice', '温':'Warm', '冷':'Iced', '冰':'Iced', '热':'Hot' };
  return String(value).replace(/冲泡方式|换燕麦奶|原配方|热萃|冷泡|份量|分量|整份|一份|半份|温度|常温|换奶|少冰|去冰|温|冷|冰|热/g, word => labels[word]);
}
module.exports = { yuan, modifierText, unitLabel, optionLabel };
