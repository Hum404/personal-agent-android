import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAgentAction, planReply, validateModelConfig } from '../src/engine.ts';

const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });
const config = { baseUrl: 'https://provider.example/v1/', model: 'example', apiKey: 'test' };

test('home shortcuts work without an account or network', async () => {
  for (const [command, action] of [
    ['查找附近的咖啡馆', { type: 'maps', query: '附近的咖啡馆' }],
    ['附近有什么咖啡馆？', { type: 'maps', query: '附近的咖啡馆' }],
    ['帮我打开 Wi-Fi 设置', { type: 'settings', screen: 'wifi' }],
    ['搜索今天的科技新闻', { type: 'search', query: '今天的科技新闻' }],
  ]) {
    assert.deepEqual((await planReply([user(command)])).action, action);
  }
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(15, 0, 0, 0);
  const { action } = await planReply([user('明天下午3点提醒我参加读书会')]);
  assert.equal(action.type, 'calendar');
  assert.equal(action.title, '参加读书会');
  assert.equal(Date.parse(action.start), tomorrow.getTime());
  assert.equal(Date.parse(action.end) - Date.parse(action.start), 3600000);
});

test('missing calendar time, search terms and phone number use conversational follow-ups', async () => {
  for (const [first, second, expected] of [
    ['安排团队会议', '2030年3月2日上午九点半', { type: 'calendar', title: '团队会议' }],
    ['搜索', '附近的天气预报网站', { type: 'search', query: '附近的天气预报网站' }],
    ['搜索', '当代文学', { type: 'search', query: '当代文学' }],
    ['打电话给妈妈', '123-4567', { type: 'dial', number: '1234567' }],
  ]) {
    const reply = await planReply([user(first)]);
    assert.equal(reply.action, undefined);
    const { action } = await planReply([user(first), assistant(reply.text), user(second)]);
    for (const [key, value] of Object.entries(expected)) assert.equal(action[key], value);
  }
});

test('remote proposals are bounded to recognized keys, valid dates and dial strings', () => {
  const event = { type: 'calendar', title: '读书', start: '2030-02-01T15:00:00+08:00', end: '2030-02-01T16:00:00+08:00' };
  assert.equal(isAgentAction(event), true);
  for (const invalid of [
    { type: 'shell', command: 'uname' }, { type: 'settings', screen: 'security' },
    { type: 'maps', query: '地点', url: 'custom-scheme:payload' },
    { type: 'dial', number: '*123#' }, { type: 'dial', number: '123\n' },
    { ...event, start: event.end }, { ...event, start: '2030-02-01T09:00:00' },
    { ...event, start: '2030-02-30T12:00:00Z', end: '2030-03-02T14:00:00Z' },
  ]) assert.equal(isAgentAction(invalid), false);
});

test('model configuration rejects insecure or ambiguous endpoints before a request', () => {
  for (const baseUrl of ['http://provider.example/v1', 'https://user:pass@provider.example/v1', 'https://provider.example/v1?k=test', 'https://provider.example/v1?', 'https://provider.example/v1#', 'wrong']) {
    assert.throws(() => validateModelConfig({ ...config, baseUrl }));
  }
  assert.throws(() => validateModelConfig({ ...config, apiKey: '' }));
});

test('compatible service receives conversation, and only valid replies become actions', async t => {
  let output = '{"text":"打开设置？","action":{"type":"settings"}}';
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://provider.example/v1/chat/completions');
    assert.equal(init.headers.Authorization, 'Bearer test');
    const request = JSON.parse(init.body);
    assert.equal(request.model, 'example');
    assert.deepEqual(request.messages.at(-1), user('设置'));
    assert.equal(request.messages[0].role, 'system');
    return new Response(JSON.stringify({ choices: [{ message: { content: output } }] }));
  });
  assert.deepEqual((await planReply([user('设置')], config)).action, { type: 'settings' });
  output = '{"text":"为你准备好了","action":{"type":"run","command":"command"}}';
  await assert.rejects(planReply([user('设置')], config), /操作或参数不受支持/);
  output = '我们来聊聊';
  assert.deepEqual(await planReply([user('设置')], config), { text: output });
  output = '42';
  assert.deepEqual(await planReply([user('设置')], config), { text: output });
});

test('failed credentials, cancellation and a broken service reply are surfaced', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 401 }));
  await assert.rejects(planReply([user('测试')], config), /密钥/);
  await assert.rejects(planReply([user('测试')], config, AbortSignal.abort()), /取消/);
  fetch.mock.mockImplementation(async () => new Response('<html>'));
  await assert.rejects(planReply([user('测试')], config), /内容无法读取/);
});
