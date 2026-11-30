import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getClaudeModels, isClaudeEndpoint, planClaudeReply } from '../src/claudeApi.ts';

const key = 'fixture-only';
const config = { baseUrl: 'https://api.anthropic.com/v1', apiKey: key, model: 'claude-from-list' };
const messages = [{ role: 'user', content: '打开设置' }];
const complete = (text, stop_reason = 'end_turn') => ({
  type: 'message', role: 'assistant', stop_reason, content: [{ type: 'text', text }],
});

test('recognizes only the official HTTPS origin and documented paths', () => {
  for (const path of ['', '/', '/v1', '/v1/', '/v1/messages', '/v1/models/']) {
    assert.ok(isClaudeEndpoint('https://API.ANTHROPIC.COM' + path));
  }
  for (const url of [
    'http://api.anthropic.com/v1', 'https://api.anthropic.com.attacker.invalid/v1',
    'https://api.anthropic.com:8080/v1', 'https://api.anthropic.com@other.invalid/v1',
    'https://a@api.anthropic.com/v1', 'https://@api.anthropic.com/v1',
    'https://api.anthropic.com/v1?', 'https://api.anthropic.com/v1#', 'https://api.anthropic.com/chat',
    'https://api.anthropic.com/tenant/../v1', 'https://api.anthropic.com/V1',
  ]) assert.equal(isClaudeEndpoint(url), false, url);
});

test('lists all model pages with official headers and encodes the cursor', async t => {
  const seen = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const request = new Request(url, options);
    seen.push(request);
    assert.equal(request.headers.get('x-api-key'), key);
    assert.equal(request.headers.get('anthropic-version'), '2023-06-01');
    assert.equal(request.headers.get('authorization'), null);
    assert.equal(request.credentials, 'omit');
    assert.equal(request.redirect, 'error');
    return Response.json(seen.length === 1
      ? { data: [{ id: 'x' }, { id: 'y' }], has_more: true, last_id: 'x&y' }
      : { data: [{ id: 'y' }, { id: 'z' }], has_more: false });
  });
  assert.deepEqual(await getClaudeModels(key), ['x', 'y', 'z']);
  assert.equal(seen[0].url, 'https://api.anthropic.com/v1/models?limit=100');
  assert.equal(seen[1].url, 'https://api.anthropic.com/v1/models?limit=100&after_id=x%26y');
});

test('invalid and endlessly repeated cursors fail without returning a partial catalog', async t => {
  let count = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    count++;
    return Response.json({ data: [{ id: 'fixture' }], has_more: true, last_id: 'repeated' });
  });
  await assert.rejects(getClaudeModels(key), /分页/);
  assert.equal(count, 2);
});

test('posts a real Messages payload and decodes only assistant text into a proposed action', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const req = new Request(url, options);
    assert.equal(req.method, 'POST');
    assert.equal(req.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(req.headers.get('anthropic-version'), '2023-06-01');
    assert.equal(req.headers.get('x-api-key'), key);
    const data = await req.json();
    assert.ok(data.max_tokens > 0);
    assert.equal(data.model, config.model);
    assert.match(data.system, /Ada/);
    assert.deepEqual(data.messages, messages);
    return Response.json({
      ...complete(''), content: [
        { type: 'thinking', thinking: 'internal block' },
        { type: 'text', text: '{"text":"确认打开",' }, { type: 'text', text: '"action":{"type":"settings"}}' },
      ],
    });
  });
  assert.deepEqual(await planClaudeReply([{ role: 'assistant', content: 'orphan turn' }, ...messages], config),
    { text: '确认打开', action: { type: 'settings' } });
});

test('truncation, pauses, unsupported tool turns and refusals cannot emit a phone action', async t => {
  let status = 'max_tokens';
  t.mock.method(globalThis, 'fetch', async () => Response.json(
    complete('{"text":"x","action":{"type":"settings"}}', status)));
  for (status of ['max_tokens', 'model_context_window_exceeded', 'pause_turn', 'tool_use', null]) {
    await assert.rejects(planClaudeReply(messages, config));
  }
  status = 'refusal';
  assert.deepEqual(await planClaudeReply(messages, config), { text: 'Claude 无法完成这项请求。' });
});

test('reports claimed-credit exhaustion, authentication and pending cancellation', async t => {
  let status = 400;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (!status) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    return Response.json({ error: { message: 'Your credit balance is too low.' } }, { status });
  });
  await assert.rejects(planClaudeReply(messages, config), /可用额度不足/);
  status = 401;
  await assert.rejects(getClaudeModels(key), /密钥无效/);
  status = 0;
  const ctrl = new AbortController();
  const pending = planClaudeReply(messages, config, ctrl.signal);
  ctrl.abort();
  await assert.rejects(pending, /已取消/);
});

test('no remote request with blank credentials, unsupported endpoints or pre-aborted signals', async t => {
  t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network'));
  await assert.rejects(getClaudeModels(' '), /API 密钥/);
  await assert.rejects(planClaudeReply(messages, { ...config, baseUrl: 'https://other.invalid/v1' }), /官方/);
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(getClaudeModels(key, ctrl.signal), /已取消/);
});
