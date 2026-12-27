/**
 * 智能经营分析模块（Veno）确定性算术核验护栏（脱敏核心算法展示模块）
 *
 * 设计要点：
 * 1. 严禁使用 eval() / Function()，采用手写三层递归下降解析器（Expr -> Term -> Factor）
 *    杜绝代码注入风险并精确核算含货币符号、百分号与括号的四则表达式；
 * 2. 自动校验 Markdown 成本明细表的分项小计之和与合计行（剥离尾部括号单价注释）是否一致；
 * 3. 超容差即抛出确定性错误码 MODEL_ARITHMETIC_MISMATCH 附实算差额，驱动推理编排层自愈重写。
 */

const ARITH_COST_LABEL_RE = /([+\-−×*÷/]\s*)(?:原料成本|单杯成本|平台抽佣|平台费|成本|售价|实收|原料|抽佣|佣金|包材|损耗|优惠|单价)\s*(?=[¥￥])/g;
const ARITH_LEFT_ALLOWED_RE = /^[\d.,¥￥%+\-−×*÷/()（）\s]+$/;

function fail(code, meta = {}) {
  const err = new Error(`${code}: ${meta.detail || ''}`.trim());
  err.code = code;
  err.meta = meta;
  throw err;
}

export function evalSimpleArithmeticExpr(expr) {
  const tokens = [];
  let i = 0;
  const s = String(expr ?? '').trim();
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i += 1; continue; }
    if (ch === '¥' || ch === '￥') { i += 1; continue; }
    if (ch === '(' || ch === '（') { tokens.push({ type: 'lparen' }); i += 1; continue; }
    if (ch === ')' || ch === '）') { tokens.push({ type: 'rparen' }); i += 1; continue; }
    if (ch === '+' || ch === '-' || ch === '−' || ch === '×' || ch === '*' || ch === '÷' || ch === '/') {
      const op = ch === '−' ? '-' : (ch === '×' ? '*' : (ch === '÷' ? '/' : ch));
      tokens.push({ type: 'op', value: op });
      i += 1;
      continue;
    }
    if (/\d/.test(ch)) {
      let j = i;
      while (j < s.length && /[\d,.]/.test(s[j])) j += 1;
      const numRaw = s.slice(i, j).replaceAll(',', '');
      const num = Number(numRaw);
      if (!Number.isFinite(num)) return null;
      let isPct = false;
      if (s[j] === '%') { isPct = true; j += 1; }
      tokens.push({ type: 'num', value: isPct ? num / 100 : num, isPct });
      i = j;
      continue;
    }
    return null;
  }
  if (!tokens.length) return null;
  let numCount = 0;
  let opCount = 0;
  for (const t of tokens) {
    if (t.type === 'num') numCount += 1;
    if (t.type === 'op') opCount += 1;
  }
  if (numCount < 2 || opCount < 1) return null;

  let pos = 0;
  const peek = () => tokens[pos] || null;
  const consume = () => tokens[pos++];

  function parseExpr() {
    let left = parseTerm();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek().value === '+' || peek().value === '-')) {
      const op = consume().value;
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm() {
    let left = parseFactor();
    if (left === null) return null;
    while (peek()?.type === 'op' && (peek().value === '*' || peek().value === '/')) {
      const op = consume().value;
      const right = parseFactor();
      if (right === null) return null;
      if (op === '/') {
        if (Math.abs(right) < 1e-12) return null;
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  }

  function parseFactor() {
    const tok = peek();
    if (!tok) return null;
    if (tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      const val = parseFactor();
      if (val === null) return null;
      return tok.value === '-' ? -val : val;
    }
    if (tok.type === 'lparen') {
      consume();
      const val = parseExpr();
      if (val === null || peek()?.type !== 'rparen') return null;
      consume();
      return val;
    }
    if (tok.type === 'num') {
      consume();
      return tok.value;
    }
    return null;
  }

  const result = parseExpr();
  if (result === null || pos !== tokens.length || !Number.isFinite(result)) return null;
  return result;
}

export function parseSingleCellYuan(cell) {
  let s = String(cell ?? '').replace(/\*\*/g, '').replace(/`/g, '').trim();
  s = s.replace(/\s*[（(][^）)]*[）)]\s*$/g, '').trim();
  if (!s || /待核|待补|按实点|未录入|未知|暂无|免费|N\/A|—|--|[~～–]/.test(s)) return null;
  if (/\d\s*[-–—~～/]\s*[¥￥]?\s*\d/.test(s)) return null;
  const m = s.match(/^[¥￥]?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:元)?$/);
  if (!m) return null;
  const val = Number(m[1].replaceAll(',', ''));
  return Number.isFinite(val) && val >= 0 ? val : null;
}

export function assertArithmeticConsistency(text) {
  const raw = String(text ?? '');
  if (!raw) return text;
  const lines = raw.split('\n');
  let inFence = false;

  // 1. 显式等式核验（仅校验 '=' / '＝'，跳过估算 '≈'）
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^```/.test(trimmed)) { inFence = !inFence; continue; }
    if (inFence || !trimmed || /^\|[\s:|-]+\|$/.test(trimmed) || !/[=＝]/.test(trimmed)) continue;

    const line = trimmed.replace(/https?:\/\/[^\s)\]"'<>]+/gi, ' ').replace(/`[^`\n]+`/g, ' ');
    for (let idx = 0; idx < line.length; idx += 1) {
      const ch = line[idx];
      if (ch !== '=' && ch !== '＝') continue;
      const prev = idx > 0 ? line[idx - 1] : '';
      const next = idx + 1 < line.length ? line[idx + 1] : '';
      if (/[=!<>≈~]/.test(prev) || /[=<>≈~]/.test(next)) continue;

      const rightSlice = line.slice(idx + 1);
      if (/^\s*(?:约|大概|大约|左右|不到|超过|大于|小于|至少|至多|[<>≤≥~～≈])/.test(rightSlice)) continue;
      const rhsMatch = rightSlice.match(/^\s*(?:\*\*)?\s*([+-−]?\s*[¥￥]?\s*\d[\d,]*(?:\.\d+)?)\s*(%?)/);
      if (!rhsMatch) continue;
      const afterRhs = rightSlice.slice(rhsMatch[0].length);
      if (/^\s*(?:[-–—~～]\s*[¥￥]?\s*\d|[+\-−×*÷/]\s*[¥￥]?\s*\d)/.test(afterRhs)) continue;

      const rhsClean = rhsMatch[1].replace(/[¥￥\s,]/g, '').replace('−', '-');
      const rhsVal = Number(rhsClean);
      if (!Number.isFinite(rhsVal)) continue;
      const rhsIsPct = rhsMatch[2] === '%';
      const decimals = rhsClean.includes('.') ? rhsClean.split('.')[1].length : 0;

      const leftPrepared = line.slice(0, idx).replace(ARITH_COST_LABEL_RE, '$1');
      let start = leftPrepared.length;
      while (start > 0 && /[\d.,¥￥%+\-−×*÷/()（）\s]/.test(leftPrepared[start - 1])) start -= 1;
      let lhsRaw = leftPrepared.slice(start).trim();
      const charBefore = start > 0 ? leftPrepared[start - 1] : '';
      if (/[:：A-Za-z_]/.test(charBefore)) continue;
      while (lhsRaw.startsWith('(') || lhsRaw.startsWith('（')) {
        const opens = (lhsRaw.match(/[（(]/g) || []).length;
        const closes = (lhsRaw.match(/[）)]/g) || []).length;
        if (opens > closes) lhsRaw = lhsRaw.slice(1).trim();
        else break;
      }
      if (!lhsRaw || !ARITH_LEFT_ALLOWED_RE.test(lhsRaw)) continue;
      const compactLhs = lhsRaw.replace(/\s+/g, '');
      if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(compactLhs) || /^\d{1,2}-\d{1,2}$/.test(compactLhs)) continue;

      const lhsVal = evalSimpleArithmeticExpr(lhsRaw);
      if (lhsVal === null) continue;

      const candidates = [lhsVal];
      if (rhsIsPct && (/[\/÷%]/.test(lhsRaw) || Math.abs(lhsVal) <= 10)) candidates.push(lhsVal * 100);
      let bestExpected = candidates[0];
      let minDiff = Math.abs(rhsVal - candidates[0]);
      for (let c = 1; c < candidates.length; c += 1) {
        const diff = Math.abs(rhsVal - candidates[c]);
        if (diff < minDiff) { minDiff = diff; bestExpected = candidates[c]; }
      }
      const tol = decimals >= 2
        ? Math.max(0.03, Math.abs(bestExpected) * 0.003)
        : (decimals === 1 ? Math.max(0.12, Math.abs(bestExpected) * 0.006) : Math.max(1.1, Math.abs(bestExpected) * 0.015));

      if (minDiff > tol) {
        fail('MODEL_ARITHMETIC_MISMATCH', {
          detail: `${lhsRaw} = ${rhsMatch[1].trim()}${rhsMatch[2]}（实算应为 ${bestExpected.toFixed(2)}${rhsIsPct ? '%' : ''}）`,
        });
      }
    }
  }

  // 2. Markdown 成本明细表分项小计之和校验
  inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (/^```/.test(trimmed)) { inFence = !inFence; continue; }
    if (inFence || !/^\|.*\|$/.test(trimmed)) continue;
    const tableLines = [];
    let j = i;
    while (j < lines.length && /^\|.*\|$/.test(lines[j].trim())) {
      tableLines.push(lines[j].trim());
      j += 1;
    }
    i = j - 1;
    if (tableLines.length < 4 || !/^\|[\s:|-]+\|$/.test(tableLines[1])) continue;

    const splitRow = (r) => r.slice(1, -1).split('|').map((c) => c.trim());
    const headers = splitRow(tableLines[0]);
    const costCol = headers.findIndex((h) => /(?:单杯|单份|原料)?成本|小计/.test(h) && !/率|占比|%|售价|原价|毛利|单价|进价/.test(h));
    if (costCol < 0) continue;

    const detailVals = [];
    let totalStated = null;
    let totalExempt = false;
    let hasUnparseable = false;

    for (let r = 2; r < tableLines.length; r += 1) {
      const cells = splitRow(tableLines[r]);
      if (cells.length <= costCol) { hasUnparseable = true; break; }
      const labelText = `${cells[0] || ''} ${cells[1] || ''}`;
      if (/(?:合计|总计|总成本|单杯(?:原料)?(?:总)?(?:成本|合计|小计))/.test(labelText)) {
        if (/含包材|含杯|含耗材|含人工|含损耗|另计/.test(labelText)) totalExempt = true;
        else {
          const v = parseSingleCellYuan(cells[costCol]);
          if (v !== null) totalStated = v;
        }
        continue;
      }
      const v = parseSingleCellYuan(cells[costCol]);
      if (v === null) { hasUnparseable = true; break; }
      detailVals.push(v);
    }

    if (hasUnparseable || detailVals.length < 2) continue;
    const sum = Math.round(detailVals.reduce((a, b) => a + b, 0) * 100) / 100;
    if (sum > 0 && totalStated !== null && !totalExempt) {
      const tol = Math.max(0.10, sum * 0.03);
      if (Math.abs(totalStated - sum) > tol) {
        fail('MODEL_ARITHMETIC_MISMATCH', {
          detail: `成本表分项小计之和为 ¥${sum.toFixed(2)}，但合计行写为 ¥${totalStated.toFixed(2)}`,
        });
      }
    }
  }
  return text;
}
