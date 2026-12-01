import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelInstructions, planInChat, planReply } from '../src/engine.ts';

const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });
const now = new Date(2028, 0, 31, 22, 10);
const plan = input => planInChat([user(input)], now);
const config = { baseUrl: 'https://example.test/v1', apiKey: 'test-key', model: 'test' };

test('clear in-chat intents use dedicated actions on the supplied device date', () => {
  for (const [input, expected] of [
    ['搜索火星新闻', { type: 'search', query: '火星新闻' }],
    ['搜索2+2', { type: 'search', query: '2+2' }],
    ['地图查北京故宫', { type: 'maps', query: '北京故宫' }],
    ['在地图里搜索上海博物馆', { type: 'maps', query: '上海博物馆' }],
    ['查找附近的咖啡馆', { type: 'maps', query: '附近的咖啡馆' }],
  ]) assert.deepEqual(plan(input)?.action, expected, input);
  for (const input of ['明天下午三点安排读书会', '安排明天下午三点读书会', '明天下午三点，安排读书会']) {
    const reply = plan(input);
    assert.deepEqual(reply?.action, {
      type: 'calendar', title: '读书会',
      start: new Date(2028, 1, 1, 15).toISOString(), end: new Date(2028, 1, 1, 16).toISOString(),
    }, input);
    assert.match(reply.text, /核对.*确认后.*日历/);
  }
});

test('the active model keeps complex, recurring, external and conversational requests', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: '{"text":"来自模型"}' } }] })));
  const requests = [
    '日历中明天下午三点有什么安排', '明天下午三点会下雨吗？', '明天下午三点安排读书会，持续两小时',
    '安排每周一下午三点读书会', '明天下午三点到五点安排读书会', '明天下午三点安排读书会，地点在图书馆',
    '明天下午三点安排读书会，提前十分钟通知我', '搜索火星新闻并总结三条', '地图查北京故宫然后查开放时间',
    '用浏览器搜索火星新闻', '打开高德地图搜索故宫', '打开时钟', '打开计算器', '在文件里搜索报告',
    '现在的会议几点结束？', '地图投影是什么？', '导航栏怎么用？', '搜索引擎为什么要建立索引？', '推荐一本书', '请比较东京和伦敦的时间',
  ];
  for (const input of requests) {
    assert.equal(plan(input), null, input);
    assert.deepEqual(await planReply([user(input)], config), { text: '来自模型' }, input);
  }
  assert.equal(fetch.mock.callCount(), requests.length);
  for (const [input, type] of [
    ['明天下午三点安排读书会', 'calendar'], ['地图查北京故宫', 'maps'], ['搜索火星新闻', 'search'],
  ]) assert.equal((await planReply([user(input)], config)).action?.type, type, input);
  assert.match((await planReply([user('东京现在几点')], config)).text, /东京现在是/);
  assert.match((await planReply([user('128 × 36')], config)).text, /4608/);
  assert.equal(fetch.mock.callCount(), requests.length);
  await assert.rejects(planReply([user('2+2')], config, AbortSignal.abort()), /取消/);
});

test('keep pending slot answers in their original context', async () => {
  for (const [first, second, expected] of [
    ['搜索', '2+2', { type: 'search', query: '2+2' }],
    ['地图', '伦敦', { type: 'maps', query: '伦敦' }],
    ['安排读书会', '明天下午三点', { type: 'calendar', title: '读书会' }],
    ['拨打电话', '123-4567', { type: 'dial', number: '1234567' }],
    ['点击闹钟', '时钟', { type: 'device', app: '时钟', steps: [{ op: 'tap', label: '闹钟' }] }],
  ]) {
    const prompt = (await planReply([user(first)])).text;
    const action = planInChat([user(first), assistant(prompt), user(second)], now)?.action;
    assert.ok(action, first);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(action[key], value, first);
  }
});

test('local external launches are distinct from in-chat previews', async () => {
  const external = [
    ['打开时钟', '时钟'], ['打开计算器', '计算器'], ['打开地图查故宫', '地图'],
    ['打开浏览器搜索火星新闻', '浏览器'], ['用浏览器搜索火星新闻', '浏览器'], ['在高德地图里搜索外滩', '高德地图'],
  ];
  for (const [input, app] of external) {
    const { action } = await planReply([user(input)]);
    assert.equal(action?.type, 'device', input);
    assert.equal(action.app, app, input);
  }
  for (const query of ['日历中明天下午三点有什么安排', '明天下午三点会下雨吗？', '安排每天明天下午三点读书会',
    '明天下午三点安排读书会，带上参考资料', '搜索新闻并概括三条']) {
    assert.equal((await planReply([user(query)])).action, undefined, query);
  }
  assert.match(modelInstructions(), /Ada 中查看网页搜索结果/);
  assert.match(modelInstructions(), /地图位置/);
  assert.match(modelInstructions(), /确认后写入所选日历/);
});
