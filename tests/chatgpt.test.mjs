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
  await assert.rejects(() => planSubscriptionReply(entries, model, unknown), {
    message: '模型给出的操作或参数不受支持，请补充要求后重试。',
  });
});

const expoReplyError = (type, reason) =>
  new Error(`Call to function 'AdaChatGpt.reply' has been rejected.\n→ Caused by: ${type}: ${reason}`);

function rejectsTransportError(error, messageText) {
  const client = transport(async () => { throw error; });
  return assert.rejects(planSubscriptionReply([message('问题')], model, client), { message: messageText });
}

test('Android promise rejections and ordinary errors expose only the localized Ada reason', async () => {
  for (const [type, reason] of [
    ['java.io.IOException', 'ChatGPT 未返回流式响应。'],
    ['java.io.IOException', 'ChatGPT 返回了无法识别的响应（HTTP 200，text/html）。请检查网络或代理设置后重试。'],
    ['java.io.IOException', 'ChatGPT 流式数据行不完整或过大，请重试。'],
    ['java.lang.IllegalStateException', '当前 ChatGPT 账户已切换，请重新选择模型。'],
    ['expo.modules.adachatgpt.ChatGptApiException', '已达到 ChatGPT 用量限制，请在 ChatGPT 的用量设置中查看。'],
    ['expo.modules.adachatgpt.ChatGptApiException', 'ChatGPT 服务返回 HTTP 502，请稍后重试。'],
    ['expo.modules.adachatgpt.OAuthFailure', 'ChatGPT 授权服务返回 HTTP 503。'],
  ]) {
    await rejectsTransportError(expoReplyError(type, reason), reason);
    await rejectsTransportError(new Error(reason), reason);
  }
  await rejectsTransportError(
    expoReplyError('java.io.IOException', 'ChatGPT 返回了无法识别的响应（HTTP 203，application/fixture-private-value）。请检查网络或代理设置后重试。'),
    'ChatGPT 返回了无法识别的响应（HTTP 203，其他类型）。请检查网络或代理设置后重试。',
  );
});

test('raw response bodies, headers, traces and unrelated Expo errors stay out of chat', async () => {
  const fallback = '未能完成 ChatGPT 请求，请检查网络和模型设置中的 ChatGPT 连接后重试。';
  for (const error of [
    expoReplyError('java.io.IOException', '<html>fixture-private-value</html>'),
    expoReplyError('java.io.IOException', 'ChatGPT 未返回流式响应。\nAuthorization: Bearer fixture-private-value'),
    expoReplyError('java.io.IOException', 'ChatGPT 返回了无法识别的响应（HTTP 200，text/html; secret=fixture）。请检查网络或代理设置后重试。'),
    expoReplyError('org.json.JSONException', '{"access_token": "fixture-private-value"}'),
    new Error("Call to function 'AdaChatGpt.signIn' has been rejected.\n→ Caused by: java.io.IOException: ChatGPT 未返回流式响应。"),
    new Error('ChatGPT 服务返回 HTTP 502，请稍后重试。fixture-private-value'),
    'fixture-private-value', null,
  ]) {
    await rejectsTransportError(error, fallback);
  }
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

test('cancellation wins over a concurrent native rejection', async () => {
  const ctrl = new AbortController();
  const client = transport(async () => {
    ctrl.abort();
    throw expoReplyError('java.io.IOException', '等待 ChatGPT 响应超时，请重试。');
  });
  await assert.rejects(planSubscriptionReply([message('问题')], model, client, ctrl.signal), { message: '请求已取消。' });
});
