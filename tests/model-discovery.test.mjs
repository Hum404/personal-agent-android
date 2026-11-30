import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchProviderModels } from '../src/modelDiscovery.ts';

const apiKey = 'fixture-provider-key';
const customBase = 'https://models.example/tenant/v1';
const catalogUrl = 'https://models.dev/catalog.json';

// The catalogue is deliberately populated with both other providers and models
// whose public ID differs from the map key.
const catalog = { providers: {
  openai: { models: {
    firstEntry: { id: ' Chat-Extra ' },
    duplicate: { id: 'chat-extra' },
    'chat-basic': {},
  } },
  deepseek: { models: {
    'reasoner-one': { id: 'reasoner-one' },
    'model-two': { id: ' ds-chat ' },
  } },
  unrelated: { models: { third: { id: 'never-include-this' } } },
} };

function recordRequests(t, reply) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const request = new Request(url, options);
    calls.push(request);
    return reply(request);
  });
  return calls;
}

test('direct listing preserves first casing and provider order and drops unusable IDs', async t => {
  const calls = recordRequests(t, () => Response.json({ data: [
    { id: ' Zeta-V2  ' }, { id: 'alpha' }, { id: 'zeta-v2' },
    { id: ' ' }, {}, null, { id: 'ALPHA' }, { id: 42 }, { id: 'line\nbreak' },
    { id: 'z'.repeat(201) }, { id: 'beta' },
  ] }));
  const result = await fetchProviderModels({ baseUrl: customBase, apiKey });
  assert.equal(result.source, 'provider');
  assert.deepEqual(result.models, ['Zeta-V2', 'alpha', 'beta']);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].url, customBase + '/models');
  assert.equal(calls[0].headers.get('authorization'), 'Bearer ' + apiKey);
});

test('pasted endpoint suffixes normalize under a tenant base and keyless listing needs no authorization header', async t => {
  const calls = recordRequests(t, () => Response.json({ data: [{ id: 'public' }] }));
  for (const suffix of ['', '/', '/responses/', '/chat/completions', '/models/']) {
    const result = await fetchProviderModels({ baseUrl: customBase + suffix, apiKey: '' });
    assert.deepEqual(result.models, ['public']);
  }
  assert.equal(calls.length, 5);
  for (const req of calls) {
    assert.equal(req.url, customBase + '/models');
    assert.equal(req.headers.has('authorization'), false);
  }
});

for (const [providerBase, status, expected] of [
  ['https://api.openai.com/v1', 401, ['Chat-Extra', 'chat-basic']],
  ['https://api.deepseek.com', 200, ['reasoner-one', 'ds-chat']],
]) {
  test('catalog fallback includes only matching provider for ' + providerBase, async t => {
    const calls = recordRequests(t, req => req.url === catalogUrl
      ? Response.json(catalog)
      : Response.json({ data: [] }, { status }));
    const result = await fetchProviderModels({ baseUrl: providerBase, apiKey });
    assert.equal(result.source, 'catalog');
    assert.deepEqual(result.models, expected);
    assert.ok(result.notice, 'explain the models came from the public catalog');
    assert.deepEqual(calls.map(req => req.url), [providerBase + '/models', catalogUrl]);
    assert.equal(calls[0].headers.get('authorization'), 'Bearer ' + apiKey);
    assert.equal(calls[1].method, 'GET');
    assert.equal(calls[1].headers.has('authorization'), false);
    assert.equal(calls[1].headers.has('cookie'), false);
    assert.equal(calls[1].credentials, 'omit');
    assert.equal(calls[1].url.includes(apiKey), false);
  });
}

test('unrecognized custom endpoint failure can be handled manually and cannot impersonate an official origin', async t => {
  const baseUrl = 'https://api.openai.com.proxy.example/v1';
  const calls = recordRequests(t, () => Response.json({ error: 'no model listing' }, { status: 404 }));
  await assert.rejects(() => fetchProviderModels({ baseUrl, apiKey }));
  assert.deepEqual(calls.map(req => req.url), [baseUrl + '/models']);
});

test('an unrelated catalog entry cannot satisfy a failed lookup', async t => {
  const calls = recordRequests(t, req => req.url === catalogUrl
    ? Response.json({ providers: { other: { models: { leaked: {} } } } })
    : Response.json({ data: [] }));
  await assert.rejects(() => fetchProviderModels({ baseUrl: 'https://api.mistral.ai/v1', apiKey }));
  assert.deepEqual(calls.map(req => req.url), ['https://api.mistral.ai/v1/models', catalogUrl]);
});

test('insecure and ambiguous endpoints are rejected before contacting a server', async t => {
  const calls = recordRequests(t, () => Response.json({ data: [] }));
  for (const baseUrl of [
    '', 'not-a-url', 'http://api.openai.com/v1', 'https://user:pw@api.openai.com/v1',
    'https://api.openai.com/v1?token=extra', 'https://api.openai.com/v1#other',
  ]) {
    await assert.rejects(() => fetchProviderModels({ baseUrl, apiKey }));
  }
  assert.equal(calls.length, 0);
});

test('aborting a running lookup prevents a public catalog fallback', async t => {
  const ctrl = new AbortController();
  let notifyStarted;
  const started = new Promise(resolve => { notifyStarted = resolve; });
  const calls = recordRequests(t, req => new Promise((_, reject) => {
    notifyStarted();
    req.signal.addEventListener('abort', () => reject(req.signal.reason), { once: true });
  }));
  const pending = fetchProviderModels({ baseUrl: 'https://api.openai.com/v1', apiKey }, ctrl.signal);
  await started;
  ctrl.abort();
  await assert.rejects(pending);
  assert.deepEqual(calls.map(req => req.url), ['https://api.openai.com/v1/models']);
});
