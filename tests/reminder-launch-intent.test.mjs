import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const config = require('../app.json').expo;
const plugin = '../modules/ada-device/withReminderIntent.js';

test('the prebuild preserves the newest notification intent before the React runtime receives it', () => {
  assert.ok(config.plugins.includes(plugin.replace('../', './')));
  const { retainNewIntent } = require(plugin);
  const template = 'class MainActivity : ReactActivity() {\n  override fun getMainComponentName() = "main"\n}';
  const generated = retainNewIntent(template);
  assert.match(generated, /override fun onNewIntent\(intent: android\.content\.Intent\) \{[^}]*setIntent\(intent\)\s+super\.onNewIntent\(intent\)/);
  assert.match(generated, /override fun getMainComponentName\(\)/);
  assert.equal(retainNewIntent(generated), generated);
});
