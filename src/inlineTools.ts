import type { AgentReply } from './engine.ts';
import { inlineClock } from './inlineClock.ts';

const digits = '零一二三四五六七八九';
const calcHint = '请输入一个完整的算式，例如 12 × (3 + 4)。支持加、减、乘、除、括号和百分数。';
const rangeHint = '这个算式超出了本机计算范围，请缩短算式或减小数值。';

function chineseInteger(raw: string): bigint {
  const text = raw.replace(/两/g, '二').replace(/〇/g, '零');
  if (/^[零一二三四五六七八九]+$/.test(text)) {
    return BigInt([...text].map(c => digits.indexOf(c)).join(''));
  }
  let total = 0n;
  let section = 0n;
  let digit = 0n;
  let lastUnit = 10000;
  let lastLargeUnit = Infinity;
  const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000, 万: 10000, 亿: 100000000 };
  for (const [i, char] of [...text].entries()) {
    const n = digits.indexOf(char);
    if (n >= 0) {
      if (digit !== 0n) throw new Error(calcHint);
      digit = BigInt(n);
      continue;
    }
    const unit = units[char];
    if (unit >= 10000) {
      if (unit >= lastLargeUnit || section + digit === 0n) throw new Error(calcHint);
      total += (section + digit) * BigInt(unit);
      lastLargeUnit = unit;
      section = 0n;
      lastUnit = 10000;
    } else {
      if (unit >= lastUnit || (digit === 0n && !(i === 0 && unit === 10))) throw new Error(calcHint);
      section += (digit || 1n) * BigInt(unit);
      lastUnit = unit;
    }
    digit = 0n;
  }
  // A trailing digit in 一百二 could mean 102 or 120. Ask for an explicit number.
  if (digit && lastUnit >= 100 && !text.includes('零') && (section || total)) throw new Error(calcHint);
  return total + section + digit;
}

function normalizeExpression(source: string): string {
  const translated = source
    .replace(/百分之\s*([0-9.零〇一二两三四五六七八九十百千万亿点]+)/g, '$1%')
    .replace(/\bpercent\b/gi, '%')
    .replace(/乘以|乘|\btimes\b|[×✕＊]/gi, '*')
    .replace(/除以|\bdivided by\b|÷/gi, '/')
    .replace(/加上|加|\bplus\b/gi, '+')
    .replace(/减去|减|负|\bminus\b|−/gi, '-')
    .replace(/(\d|\))\s*[xX]\s*(?=[\d.(])/g, '$1*');
  const numerals = translated.replace(/[零〇一二两三四五六七八九十百千万亿]+(?:点[零〇一二三四五六七八九]+)?/g, match => {
    const [whole, decimal] = match.split('点');
    return String(chineseInteger(whole)) + (decimal ? '.' + [...decimal.replace(/〇/g, '零')].map(c => digits.indexOf(c)).join('') : '');
  });
  return numerals.replace(/(\d|\))\s*的\s*(?=(?:\d+(?:\.\d+)?|\.\d+)\s*%)/g, '$1*')
    .replace(/%\s*of\b/gi, '%*');
}

type Fraction = { n: bigint; d: bigint };
const limit = BigInt('1' + '0'.repeat(100));

function fraction(n: bigint, d = 1n): Fraction {
  if (d === 0n) throw new Error('除数不能为零。');
  if (d < 0n) { n = -n; d = -d; }
  let a = n < 0n ? -n : n;
  let b = d;
  while (b !== 0n) [a, b] = [b, a % b];
  n /= a;
  d /= a;
  if (n <= -limit || n >= limit || d >= limit) throw new Error(rangeHint);
  return { n, d };
}

function numberFromToken(token: string): Fraction {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(token)) throw new Error(calcHint);
  const [whole, decimal = ''] = token.split('.');
  if (whole.length + decimal.length > 80) throw new Error(rangeHint);
  return fraction(BigInt(whole + decimal), BigInt('1' + '0'.repeat(decimal.length)));
}

function evaluate(expression: string): Fraction {
  const tokens = expression.match(/\d+(?:\.\d*)?|\.\d+|[^\s]/g) ?? [];
  if (tokens.length > 128) throw new Error(rangeHint);
  let index = 0;

  function operand(): Fraction {
    const token = tokens[index++];
    if (token === '+' || token === '-') {
      const signed = operand();
      return { n: token === '-' ? -signed.n : signed.n, d: signed.d };
    }
    let value: Fraction;
    if (token === '(') {
      value = sum();
      if (tokens[index++] !== ')') throw new Error(calcHint);
    } else {
      value = numberFromToken(token ?? '');
    }
    if (tokens[index] === '%') {
      index++;
      value = fraction(value.n, value.d * 100n);
    }
    return value;
  }

  function product(): Fraction {
    let value = operand();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const op = tokens[index++];
      const next = operand();
      value = op === '*' ? fraction(value.n * next.n, value.d * next.d) : fraction(value.n * next.d, value.d * next.n);
    }
    return value;
  }

  function sum(): Fraction {
    let value = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const op = tokens[index++];
      const next = product();
      const delta = value.d * next.n;
      value = fraction(value.n * next.d + (op === '+' ? delta : -delta), value.d * next.d);
    }
    return value;
  }

  const result = sum();
  if (index !== tokens.length) throw new Error(calcHint);
  return result;
}

function formatResult(value: Fraction): string {
  const { n, d } = value;
  if (d === 1n) return String(n);
  const magnitude = n < 0n ? -n : n;
  let remainder = magnitude % d;
  let decimals = '';
  while (remainder && decimals.length < 24) {
    remainder *= 10n;
    decimals += String(remainder / d);
    remainder %= d;
  }
  if (remainder) return String(n) + '/' + String(d);
  return (n < 0n ? '-' : '') + String(magnitude / d) + '.' + decimals;
}

function arithmetic(input: string): string | null {
  // Full-width keyboard characters have the same meaning; compatibility folding can change 2² into 22.
  const raw = input.replace(/[！-～]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .trim().replace(/[?!。]+$/, '').trim();
  const polite = raw.replace(/^(?:(?:请问|请你|请|帮我|给我|麻烦你|麻烦|我想知道|告诉我|please\b)\s*)+/i, '');
  const intro = /^(?:计算(?:一下|下)?|算一下|算一算|算算|算下|算(?=[\s(\d零一二两三四五六七八九十百])|求值|calculate\b|what(?:['’]s| is)\s+|how much is\s+)\s*[:,]?\s*/i;
  const explicit = intro.test(polite);
  const compact = polite.replace(intro, '').replace(/\s*(?:(?:等于|是)(?:多少|几)|的?(?:结果|答案)(?:是什么|是多少)?|=\s*(?:多少|几)?)(?:呢|呀|啊|吗)?$/, '').trim();
  const asked = explicit || compact !== polite;
  if (!compact) return asked ? calcHint : null;
  if (!asked && (/^(?:\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}\/\d{1,2}\/\d{4})$/.test(compact) ||
      /^(?:\+?\d{1,4}[- ])?(?:\(?\d{2,4}\)?[- ]\d{3,4}[- ]\d{4}|\d{1,4}[- ]\d{5,})$/.test(compact))) return null;
  // Match the entire input. A unit, an app name or a second request belongs to another route.
  if (/[^0-9\s.+\-−×✕＊*/÷()%xX零〇一二两三四五六七八九十百千万亿点加上减去负乘以除]/.test(
    compact.replace(/百分之|的(?=\s*(?:百分之|[\d.]+\s*%))|\b(?:plus|minus|times|divided by|percent|of)\b/gi, ''),
  )) return null;
  if (!/[\d零〇一二两三四五六七八九十百千万亿]/.test(compact)) return asked ? calcHint : null;
  if (!asked && !/[+*/%×✕＊÷加减乘除]|百分之|[\d)零一二两三四五六七八九十百千万亿]\s*[-−xX]/.test(compact) &&
      !/\b(?:plus|minus|times|divided by|percent)\b/i.test(compact)) return null;
  if (compact.length > 256) return rangeHint;
  try {
    const expression = normalizeExpression(compact);
    const result = formatResult(evaluate(expression));
    return expression.replace(/\*/g, '×').replace(/\//g, '÷') + ' = ' + result;
  } catch (error) {
    return error instanceof Error ? error.message : calcHint;
  }
}

export function answerInline(input: string, now: Date = new Date()): AgentReply | null {
  if (input.length > 4096 || /[\u0000-\u001f\u007f]/.test(input) || !input.trim()) return null;
  const text = arithmetic(input) ?? inlineClock(input, now);
  return text ? { text } : null;
}
