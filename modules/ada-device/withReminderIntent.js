const { withMainActivity } = require('expo/config-plugins');

const handler = `  override fun onNewIntent(intent: android.content.Intent) {
    // Linking.getInitialURL() reads getIntent() if the JS runtime starts after this callback.
    setIntent(intent)
    super.onNewIntent(intent)
  }`;

function retainNewIntent(source) {
  if (source.includes(handler)) return source;
  const mainActivity = /class MainActivity\s*:\s*ReactActivity\(\)\s*\{/;
  if (!mainActivity.test(source) || /override\s+fun\s+onNewIntent\s*\(/.test(source)) {
    throw new Error('Ada needs MainActivity.onNewIntent to retain the incoming intent before React handles it.');
  }
  return source.replace(mainActivity, opening => opening + '\n' + handler + '\n');
}

module.exports = config => withMainActivity(config, settings => {
  settings.modResults.contents = retainNewIntent(settings.modResults.contents);
  return settings;
});
module.exports.retainNewIntent = retainNewIntent;
