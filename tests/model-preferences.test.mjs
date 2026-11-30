import assert from 'node:assert/strict';
import { test } from 'node:test';
import { localPreferences, readModelPreferences } from '../src/modelPreferences.ts';

const api = { baseUrl: 'https://api.example/v1', model: 'saved', apiKey: 'test-key' };
const selected = { model: 'from-plan', accountId: 'account-a' };

test('existing settings still select the saved API profile when upgrading', () => {
  assert.deepEqual(readModelPreferences(null), localPreferences);
  assert.deepEqual(readModelPreferences(api), { api, subscription: null });
});
test('subscription choice is account-bound and does not overwrite the independent API profile', () => {
  assert.deepEqual(readModelPreferences({ version: 2, api, subscription: selected }), {
    api,
    subscription: selected,
  });
  assert.throws(() => readModelPreferences({ version: 2, api, subscription: { model: 'unbound' } }));
});

test('signing out pauses a previously saved API profile until the user switches to it', () => {
  const paused = { api, subscription: null, apiPaused: true };
  assert.deepEqual(readModelPreferences({ version: 2, ...paused }), paused);
});
