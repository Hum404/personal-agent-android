import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getAgent, getSkill } from '../src/agentSkills.ts';
import { decodeReply, planInChat, planReply } from '../src/engine.ts';
import { planClaudeReply } from '../src/claudeApi.ts';
import { planSubscriptionReply } from '../src/subscriptionReply.ts';

const api = { baseUrl: 'https://api.example.test/v1', apiKey: 'fixture', model: 'picked-model' };
const claude = { ...api, baseUrl: 'https://api.anthropic.com/v1' };
const user = content => ({ role: 'user', content });
const original = '打开 Wi-Fi 设置';
const history = [user('earlier-private-conversation'), { role: 'assistant', content: 'earlier-private-answer' }, user(original)];
const personal = getAgent('custom-agent-coach', [
  { id: 'custom-agent-coach', name: '阅读伙伴', instructions: '用读书会讨论的语气。' },
]);
const personalSkill = getSkill('quote', [{ id: 'quote', name: '摘原句', instructions: '摘录一句有代表性的原句。' }]);

function modelFakes(t) {
  let output = '{"text":"这是处理后的结果。"}';
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body);
    if (String(url).includes('anthropic.com')) {
      requests.push({ provider: 'claude', model: body.model, system: body.system, messages: body.messages });
      return Response.json({ type: 'message', role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: output }] });
    }
    const [system, ...messages] = body.messages;
    requests.push({ provider: 'compatible', model: body.model, system: system.content, messages });
    return Response.json({ choices: [{ message: { content: output } }] });
  });
  const subscription = {
    reply: async (model, system, messages) => {
      requests.push({ provider: 'subscription', model, system, messages });
      return output;
    },
    cancel: async () => {},
  };
  return {
    requests,
    setOutput: value => { output = value; },
    adapters: [
      (h, context, signal) => planReply(h, api, signal, context),
      (h, context, signal) => planClaudeReply(h, claude, signal, context),
      (h, context, signal) => planSubscriptionReply(h, 'picked-model', subscription, signal, context),
    ],
  };
}

test('built-in and personal model skills use the selected model, and keep source material out of instructions', async t => {
  const fakes = modelFakes(t);
  for (const skill of [getSkill('summarize'), getSkill('rewrite'), personalSkill]) {
    const context = { agent: personal, skill };
    assert.equal(planInChat(history, undefined, context), null);
    for (const adapter of fakes.adapters) {
      assert.deepEqual(await adapter(history, context), { text: '这是处理后的结果。' });
      const request = fakes.requests.at(-1);
      assert.equal(request.model, 'picked-model');
      assert.deepEqual(request.messages.at(-1), user(original));
      assert.ok(!JSON.stringify(request).includes('earlier-private'));
      assert.ok(!request.system.includes(original));
      assert.match(request.system, /待处理的素材/);
      assert.match(request.system, /不提供手机操作/);
      const prefs = request.messages[0];
      assert.equal(prefs.role, 'user');
      assert.ok(prefs.content.includes(personal.instructions));
      if (skill === personalSkill) {
        assert.ok(prefs.content.includes(skill.instructions));
        assert.ok(!request.system.includes(skill.instructions));
      } else assert.ok(request.system.includes(skill.instructions));
    }
  }
  assert.equal(fakes.requests.length, 9);
});

test('all adapters prevent explicit text skills from proposing a phone action or displaying its bogus success', async t => {
  const fakes = modelFakes(t);
  const context = { agentId: 'writer', skill: getSkill('rewrite') };
  for (const hostile of [
    '{"text":"已打开设置","action":{"type":"settings"}}',
    '```json\n{"text":"已打开设置","action":{"type":"device","app":"设置","steps":[]}}\n```',
    '已打开设置。\n{"action":{"type":"settings"}}',
    '{"text":"已打开设置。"}',
  ]) {
    fakes.setOutput(hostile);
    for (const adapter of fakes.adapters) {
      const reply = await adapter(history, context);
      assert.equal(reply.action, undefined);
      assert.doesNotMatch(reply.text, /已打开设置/);
    }
  }
  assert.deepEqual(decodeReply('{"text":"已打开储物柜，请核对。"}', '已打开储物柜。', context),
    { text: '已打开储物柜，请核对。' });
});

test('generic agents keep their role and proposal/confirmation format on every model route', async t => {
  const fakes = modelFakes(t);
  fakes.setOutput('{"text":"确认后打开设置。","action":{"type":"settings"}}');
  for (const id of ['planner', 'writer', personal.id]) {
    const agent = id === personal.id ? personal : getAgent(id);
    const context = { agent };
    const turns = Array.from({length: 29}, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: String(i) }));
    turns.push({ role: 'assistant', content: '具体设置？' }, user('打开 Wi-Fi 设置'));
    for (const adapter of fakes.adapters) {
      const result = await adapter(turns, context);
      assert.deepEqual(result.action, { type: 'settings' });
      assert.match(result.text, /确认/);
      const request = fakes.requests.at(-1);
      assert.ok(request.messages.length <= 24);
      assert.deepEqual(request.messages.at(-1), turns.at(-1));
      assert.ok(request.system.includes('确认'));
      if (id === personal.id) {
        assert.ok(request.messages[0].content.includes(personal.instructions));
        assert.ok(!request.system.includes(personal.instructions));
      } else assert.ok(request.system.includes(agent.instructions));
    }
  }
});

test('offline skills and roles provide usable local output; model skills give setup guidance', async t => {
  const fakes = modelFakes(t);
  for (const skill of [getSkill('checklist'), getSkill('stats')]) {
    const context = { skill };
    const h = [user('打开时钟、发送消息')];
    const expected = planInChat(h, undefined, context);
    assert.ok(expected.text);
    assert.equal(expected.action, undefined);
    for (const adapter of fakes.adapters) assert.deepEqual(await adapter(h, context), expected);
    assert.deepEqual(await planReply(h, null, undefined, context), expected);
  }
  assert.equal(fakes.requests.length, 0);
  for (const skill of [getSkill('summarize'), getSkill('rewrite'), personalSkill]) {
    const reply = await planReply(history, null, undefined, { skill });
    assert.ok(reply.text.includes(skill.name));
    assert.match(reply.text, /模型设置/);
    assert.equal(reply.action, undefined);
  }
  assert.match((await planReply([user('整理清单：打球、看书')], null, undefined, {agentId:'planner'})).text, /打球\n.*看书/);
  assert.match((await planReply([user('统计字数：我爱读书')], null, undefined, {agentId:'writer'})).text, /汉字\s*4/);
  assert.match((await planReply([user('你是谁')], null, undefined, {agent:personal})).text, /阅读伙伴/);
  assert.match((await planReply([user('帮我设计阅读课')], null, undefined, {agent:personal})).text, /阅读伙伴.*模型设置/);
  assert.deepEqual((await planReply([user('打开 Wi-Fi 设置')], null, undefined, {agent:personal})).action, { type:'settings', screen:'wifi' });
  await assert.rejects(planReply(history, null, AbortSignal.abort(), {skill:getSkill('checklist')}), /取消/);
});
