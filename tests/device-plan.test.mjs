import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decodeReply, isAgentAction, planReply } from '../src/engine.ts';
import { planClaudeReply } from '../src/claudeApi.ts';
import { planSubscriptionReply } from '../src/subscriptionReply.ts';

const user = content => ({ role: 'user', content });
const local = content => planReply([user(content)]);
const plan = (app, steps = []) => ({ type: 'device', app, steps });
const tap = label => ({ op: 'tap', label });
const searchText = text => ({ op: 'searchText', text });

test('local app launches, exact-label navigation and search text preserve every requested step', async () => {
  for (const [request, expected] of [
    ['打开时钟', plan('时钟')],
    ['打开支付宝', plan('支付宝')],
    ['帮我打开时钟，然后点击“闹钟”，再向下滚动，返回上一页', plan('时钟', [tap('闹钟'), { op: 'scroll', direction: 'down' }, { op: 'back' }])],
    ['打开 VLC 媒体播放器，点击播放列表', plan('VLC 媒体播放器', [tap('播放列表')])],
    ['打开音乐，点击设置', plan('音乐', [tap('设置')])],
    ['打开音乐，点击搜索，在搜索框输入“爵士乐”', plan('音乐', [tap('搜索'), searchText('爵士乐')])],
    ['打开 Clock，点击 Cities，点击 Search，在搜索框输入 Tokyo', plan('Clock', [tap('Cities'), tap('Search'), searchText('Tokyo')])],
    ['在文件里搜索报告', plan('文件', [tap('搜索'), searchText('报告')])],
    ['打开音乐搜索爵士乐', plan('音乐', [tap('搜索'), searchText('爵士乐')])],
    ['打开音乐在搜索框输入爵士乐', plan('音乐', [searchText('爵士乐')])],
    ['打开计算器，点击7，点击+，点击2，点击=', plan('计算器', [tap('7'), tap('+'), tap('2'), tap('=')])],
  ]) {
    const reply = await local(request);
    assert.deepEqual(reply.action, expected, request);
    assert.equal(isAgentAction(reply.action), true);
  }
});

test('missing target asks for the app, and an explicit app response restores the original step', async () => {
  const ask = await local('点击闹钟');
  assert.equal(ask.action, undefined);
  assert.match(ask.text, /应用/);
  const reply = await planReply([user('点击闹钟'), { role: 'assistant', content: ask.text }, user('时钟')]);
  assert.deepEqual(reply.action, plan('时钟', [tap('闹钟')]));
});

test('incomplete, overlong, unsupported and sensitive local instructions do not return partial plans', async () => {
  for (const request of [
    '打开时钟，点击闹钟，然后帮我设个闹钟',
    '打开时钟，点击', '打开时钟，然后', '打开时钟把闹钟关掉', '打开相机拍一张照片', '打开相册看看照片',
    '打开时钟，' + Array(9).fill('向下滚动').join('，'),
    '打开微信给朋友发消息', '打开微信，点击发送',
    '打开钱包，点击转账', '打开设置，点击允许',
    '打开相册，点击删除', '打开时钟，点击(320,440)', '打开 com.android.deskclock',
    '打开音乐，点击搜索，在搜索框输入我的验证码', '打开音乐，在备注框输入你好',
    '打开音乐，在搜索框输入爵士乐，然后提交',
  ]) {
    const reply = await local(request);
    assert.equal(reply.action, undefined, request);
    assert.ok(reply.text.length > 0);
  }
});

test('persisted and model device actions share strict shape, bounds, visible-only targets and sensitive control checks', () => {
  assert.equal(isAgentAction(plan('Clock', Array(8).fill(tap('2025')))), true);
  assert.equal(isAgentAction(plan('Files', [searchText('a'.repeat(120))])), true);
  for (const candidate of [
    plan(''), plan('com.android.alarmclock'), plan('https://example.com'), plan('Clock', Array(9).fill({ op: 'back' })),
    plan('C\u202elock'), plan('C'.repeat(81)), { ...plan('Clock'), package: 'com.android.alarmclock' },
    plan('Clock', [{ op: 'tap', x: 10, y: 10 }]), plan('Clock', [tap('(10,20)')]), plan('Clock', [tap('坐标(10,20)')]), plan('Clock', [tap('KEYCODE_BACK')]),
    plan('Clock', [{ op: 'back', times: 5 }]), plan('Clock', [{ op: 'scroll', direction: 'left' }]),
    plan('Clock', [{ op: 'key', key: 'ENTER' }]), plan('Music', [{ op: 'searchText', text: 'jazz', submit: true }]),
    plan('Clock', [{ op: 'input', text: 'stuff' }]), plan('Clock', [tap('允 许')]), plan('Clock', [tap('Pay')]),
    plan('Clock', [tap('确认')]), plan('Clock', [tap('发送')]), plan('Clock', [tap('上传')]), plan('Clock', [tap('登录')]),
    plan('Files', [searchText('Bearer abcdef')]), plan('Files', [searchText('a'.repeat(121))]),
    plan('Files', [searchText('secret\nkey')]), plan('Files', [searchText('1234567890123456')]),
  ]) assert.equal(isAgentAction(candidate), false, JSON.stringify(candidate));
  assert.throws(() => decodeReply(JSON.stringify({ text: 'ok', action: plan('Music', [tap('付款')]) })), /操作或参数不受支持/);
});

test('all three model transports carry the same device schema and withhold partial sensitive action proposals', async t => {
  const proposal = JSON.stringify({ text: '请确认打开。', action: plan('钱包') });
  const messages = [user('打开钱包，转账给小明')];
  const instructions = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    if (url === 'https://api.anthropic.com/v1/messages') {
      instructions.push(body.system);
      return Response.json({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: proposal }] });
    }
    instructions.push(body.messages[0].content);
    return Response.json({ choices: [{ message: { content: proposal } }] });
  });
  const config = { baseUrl: 'https://provider.example/v1', model: 'fixture', apiKey: 'fixture' };
  const replies = [
    await planReply(messages, config),
    await planClaudeReply(messages, { ...config, baseUrl: 'https://api.anthropic.com/v1' }),
    await planSubscriptionReply(messages, 'fixture', {
      reply: async (_model, prompt) => { instructions.push(prompt); return proposal; }, cancel: async () => {},
    }),
  ];
  assert.equal(instructions.length, 3);
  for (const prompt of instructions) {
    for (const keyword of ['"device"', '"tap"', '"scroll"', '"back"', '"searchText"']) assert.ok(prompt.includes(keyword));
  }
  for (const reply of replies) assert.equal(reply.action, undefined);
  assert.deepEqual(decodeReply('这是支付概念的说明。', '什么是支付？'), { text: '这是支付概念的说明。' });
});
