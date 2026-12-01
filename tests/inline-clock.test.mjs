import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inlineClock } from '../src/inlineClock.ts';

const fixed = new Date('2026-07-05T22:30:00Z');

test('world time uses the requested city and the local calendar date', () => {
  for (const [query, answer] of [
    ['北京时间', '北京现在是 2026年7月6日 06:30。'],
    ['东京现在几点了？', '东京现在是 2026年7月6日 07:30。'],
    ['我想知道东京时间', '东京现在是 2026年7月6日 07:30。'],
    ['帮我看看东京现在几点', '东京现在是 2026年7月6日 07:30。'],
    ['查询一下东京时间', '东京现在是 2026年7月6日 07:30。'],
    ['请问现在東京是几点几分？', '東京现在是 2026年7月6日 07:30。'],
    ['能告诉我伦敦现在几点吗？', '伦敦现在是 2026年7月5日 23:30。'],
    ['在纽约现在几点？', '纽约现在是 2026年7月5日 18:30。'],
    ['东京今天星期几？', '东京今天是 2026年7月6日，星期一。'],
    ["What's the time in Tokyo right now?", 'It is 07:30 on 2026-07-06 in Tokyo.'],
    ['What date is it in London?', 'Today is Sunday, 2026-07-05 in London.'],
    ['What time is it in Asia/Kathmandu?', 'It is 04:15 on 2026-07-06 in Asia/Kathmandu.'],
  ]) assert.equal(inlineClock(query, fixed), answer, query);
});

test('offsets come from the IANA database on the supplied instant, including a DST transition', () => {
  assert.equal(inlineClock('纽约几点？', new Date('2026-03-08T06:59:00Z')), '纽约现在是 2026年3月8日 01:59。');
  assert.equal(inlineClock('纽约几点？', new Date('2026-03-08T07:00:00Z')), '纽约现在是 2026年3月8日 03:00。');
  assert.equal(inlineClock('伦敦时间', new Date('2026-01-01T00:00:00Z')), '伦敦现在是 2026年1月1日 00:00。');
});

test('no city uses the actual device zone; unknown locations do not use the device clock', () => {
  const pad = n => String(n).padStart(2, '0');
  const local = fixed.getFullYear() + '年' + (fixed.getMonth() + 1) + '月' + fixed.getDate() + '日 ' +
    pad(fixed.getHours()) + ':' + pad(fixed.getMinutes()) + '。';
  assert.equal(inlineClock('现在几点？', fixed), '本机时间是 ' + local);
  assert.match(inlineClock('亚特兰蒂斯现在几点？', fixed), /时区名/);
  assert.match(inlineClock('What time is it in CST?', fixed), /Which city/);
  assert.match(inlineClock('What time is it in Asia/Atlantis?', fixed), /Which city/);
  assert.equal(inlineClock('现在几点', new Date(NaN)), null);
});

test('app launches, calendar, travel, comparisons, search and other conversations retain their routing', () => {
  for (const text of [
    '打开时钟', '打开时钟，点击闹钟', '帮我打开世界时钟查看东京时间', '帮我设置纽约时间下午三点的闹钟',
    '明天到伦敦几点', '电影几点开始', '去东京的航班现在几点', '搜索洛杉矶现在几点', '从北京导航到东京',
    '伦敦和纽约分别几点', '东京与伦敦的时差是多少', '纽约和东京现在几点？', '时间旅行是什么',
    '我们把时间都花在哪里', 'how much time is left', 'what time is it in two hours?',
    'what time does the New York store open?', 'open Clock', '{"time":"Asia/Tokyo"}', '纽约\n现在几点？',
  ]) assert.equal(inlineClock(text, fixed), null, text);
});
