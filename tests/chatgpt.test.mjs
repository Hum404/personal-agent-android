import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planSubscriptionReply } from '../src/subscriptionReply.ts';

const model = 'fixture-chat-model';
const message = content => ({ role: 'user', content });

function transport(reply) {
  return { reply, async cancel() {} };
}

test('invalid or already cancelled conversations make no subscription request', async () => {
  let calls = 0;
  const client = transport(async () => { calls++; return 'unexpected'; });
  await assert.rejects(() => planSubscriptionReply([message('question')], '  ', client));
  await assert.rejects(() => planSubscriptionReply([], model, client));
  await assert.rejects(() => planSubscriptionReply([message('   ')], model, client));
  await assert.rejects(() => planSubscriptionReply([{ role: 'assistant', content: 'A previous answer' }], model, client));
  await assert.rejects(() => planSubscriptionReply([message('new question')], model, client, AbortSignal.abort()));
  assert.equal(calls, 0);
});

test('subscription request carries the chosen model, bounded context and a confirmation-only action', async () => {
  const history = Array.from({ length: 30 }, (_, index) => message('message ' + index));
  history.push(message('x'.repeat(12345)));
  let request;
  const client = transport(async (name, instructions, messages, requestId) => {
    request = { name, instructions, messages, requestId };
    return JSON.stringify({ text: '准备打开 Wi-Fi 设置。', action: { type: 'settings', screen: 'wifi' } });
  });
  const reply = await planSubscriptionReply(history, model, client);
  assert.equal(request.name, model);
  assert.ok(request.instructions.trim());
  assert.ok(request.requestId);
  assert.deepEqual(request.messages, history.slice(-24).map(entry => ({ ...entry, content: entry.content.slice(0, 12000) })));
  assert.deepEqual(reply, { text: '准备打开 Wi-Fi 设置。', action: { type: 'settings', screen: 'wifi' } });
});

test('normal text is allowed and unknown phone actions cannot leave the reply decoder', async () => {
  const entries = [message('帮我看看')];
  const plain = await planSubscriptionReply(entries, model, transport(async () => '可以。'));
  assert.deepEqual(plain, { text: '可以。' });
  const unknown = transport(async () => JSON.stringify({ text: '执行额外操作', action: { type: 'unknown' } }));
  await assert.rejects(() => planSubscriptionReply(entries, model, unknown));
});

test('stopping cancels the matching native request and discards a late reply', async () => {
  const ctrl = new AbortController();
  let notifyStarted, finish, cancelledId;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const deferredReply = new Promise(resolve => { finish = resolve; });
  const client = {
    async reply(_name, _instructions, _messages, id) {
      notifyStarted(id);
      return deferredReply;
    },
    async cancel(id) { cancelledId = id; },
  };
  const pending = planSubscriptionReply([message('问题')], model, client, ctrl.signal);
  const failure = assert.rejects(pending);
  const requestId = await started;
  ctrl.abort();
  finish('迟到的回复');
  await failure;
  assert.equal(cancelledId, requestId);
  assert.ok(requestId);
});
