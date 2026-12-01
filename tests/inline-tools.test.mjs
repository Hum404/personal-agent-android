import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerInline } from '../src/inlineTools.ts';

test('everyday calculation requests produce a text-only answer with the correct result', () => {
  for (const [prompt, result] of [
    ['计算 128 × 0.8', '102.4'],
    ['128 × 36 等于多少', '4608'],
    ['请帮我算一下，（三加五）乘以六是多少呀？', '48'],
    ['一百零二减去十二等于几？', '90'],
    ['算算负二点五乘以四', '-10'],
    ['二〇二四加一', '2025'],
    ['５＋３×（－４＋６）＝？', '11'],
    ['１２／３／２', '2'],
    ['Please calculate .4 x (1 - .25)', '0.3'],
    ['How much is 32 divided by 8 plus 2?', '6'],
    ["What's 3 times 4 minus 2?", '10'],
    ['200 的 15% 是多少？', '30'],
    ['一百的百分之三十是多少', '30'],
    ['百分之十乘以五十', '5'],
    ['15 percent of 240', '36'],
  ]) {
    const reply = answerInline(prompt);
    assert.ok(reply?.text.endsWith(' = ' + result), prompt + ' => ' + JSON.stringify(reply));
    assert.deepEqual(Object.keys(reply), ['text']);
  }
});

test('decimal and rational arithmetic remain exact through chained operations', () => {
  assert.equal(answerInline('0.1 + 0.2').text, '0.1 + 0.2 = 0.3');
  assert.equal(answerInline('10000000000000000001-1').text, '10000000000000000001-1 = 10000000000000000000');
  assert.equal(answerInline('(1/3+1/6)*2').text, '(1÷3+1÷6)×2 = 1');
  assert.equal(answerInline('1/3').text, '1÷3 = 1/3');
  assert.equal(answerInline('0/-9').text, '0÷-9 = 0');
});

test('zero division, incomplete expressions and limits give a local explanation', () => {
  for (const prompt of ['1÷0', '5/(2-2)', '0/0']) assert.match(answerInline(prompt)?.text, /除数不能为零/, prompt);
  for (const prompt of ['计算', '请计算 3+(', '12+', '5%2', '1..5+3', '一百二加五']) {
    assert.match(answerInline(prompt)?.text, /完整的算式/, prompt);
  }
  for (const prompt of ['9'.repeat(81) + '+1', '1+'.repeat(80)+'2', '1+'.repeat(150)+'2',
    '9'.repeat(60) + '*' + '9'.repeat(60)]) {
    assert.match(answerInline(prompt)?.text, /超出/, prompt);
  }
});

test('app requests, phone data, unsupported notation and other intents are left for normal routing', () => {
  for (const prompt of [
    '打开计算器', '帮我打开计算器算 2+3', '打开计算器，点击 7，点击 +', '在计算器里计算 2+2',
    '设置 12+5 分钟的闹钟', '搜索 2+2', '明天下午3点提醒我参加读书会',
    '从东京到北京多久', '你好', '计算机怎么工作', 'what is an expression?',
    '2+2 然后打开时钟', 'let n = 3; n + 2', '1 + Date.now()', '2\n+3',
    '+', '++', '2026-09-10', '9/10/2026', '135-5555-1234', '212-555-1234', '010-12345678',
    '3.14', '192.168.2.1', '2²+3', '½×8', '12kg+3kg',
  ]) assert.equal(answerInline(prompt), null, prompt);
});

test('direct callers can pass the clock instant and receive the same reply shape', () => {
  assert.deepEqual(answerInline('我想知道东京时间', new Date('2026-07-05T22:30:00Z')), {
    text: '东京现在是 2026年7月6日 07:30。',
  });
  assert.equal(answerInline('打开时钟，点击世界时钟'), null);
});
