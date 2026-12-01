export type DeviceStep =
  | { op: 'tap'; label: string }
  | { op: 'scroll'; direction: 'up' | 'down' }
  | { op: 'back' }
  | { op: 'searchText'; text: string };

export type DeviceAction = { type: 'device'; app: string; steps: DeviceStep[] };

type Proposal = { text: string; action?: DeviceAction };
export const appQuestion = '你想在哪个应用里操作？请告诉我手机桌面上显示的应用名称。';
const explain = '请写出应用名称和每一步操作，例如“打开时钟，点击闹钟，向下滚动”。也可以让我在应用的搜索框中填写关键词。';
const sensitiveReply = '这项操作涉及账户、隐私或对外提交，请在手机上亲自完成。';
const maxSteps = 8;

const hiddenChars = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
const machineTarget = /(?:\b(?:KEYCODE_|ACTION_)|(?:坐标|coordinates?)\s*[:：(（]?\s*\d|^[a-z][a-z\d+.-]*:|[\\/<>{}[\]=@]|[a-z\d_-]+\.[a-z][a-z\d_-]*(?:\.|\b)|^\s*[\d.]+\s*[,，:×x ]\s*[\d.]+\s*$)/i;
const locationOnly = /^(?:左边|右边|上面|下面|这里|那里|第[一二三四五六七八九十\d]+个|这个|那个)(?:按钮|控件|图标)?$/;
const riskyControls = /付款|支付(?!宝)|转账|收款|红包|购买|下单|结算|充值|提现|交易|订阅付款|捐款|删除|清空|卸载|安装|格式化|重置|恢复出厂|授权|权限|允许|同意|无障碍|辅助功能|设备管理|特殊访问|开发者选项|调试|凭据|验证码|密码|口令|密钥|助记词|解锁|登录|登入|登陆|登出|退出账号|注册|账户安全|帐号安全|账号安全|共享(位置|屏幕)|分享|发送|发出|发布|转发|拨打|呼叫|挂断|上传|提交|保存更改|签署|确认订单|录音|录屏|拍摄|开启摄像头|开启麦克风/;
const riskyEnglish = /\b(?:send|submit|post|publish|forward|share|upload|call|dial|pay(?:ment)?|purchase|buy|checkout|transfer|withdraw|subscribe|delete|erase|remove|uninstall|install|reset|allow|grant|permissions?|authorize|approve|consent|accessibility|developer options|debugging|credentials?|passwords?|passcodes?|passkeys?|pin|otp|verification code|api key|secret key|sign in|log in|sign up|unlock|record)\b/i;
const genericCommit = /^(?:确定|确认|好的|是|好|继续|立即|完成|提交|同意并继续|始终允许|仅这一次|允许一次|ok|yes|done|continue|confirm|agree|always|while using the app)$/i;
const secret = /(?:密码|验证码|私钥|访问令牌|助记词|信用卡号|银行卡号|身份证号|短信内容|通讯录号码)|(?:\b(?:bearer|api[ _-]?key|secret[ _-]?key|access[ _-]?token|verification[ _-]?code|password|passcode|recovery phrase)\b)|(?:\b(?:sk-|gh[pousr]_|AKIA)[a-z0-9_-]{7,})|@[^ ]+\.[a-z]{2,}|\d(?:[ -]?\d){10,}/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function printable(value: unknown, limit: number): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 &&
    value.length <= limit && !hiddenChars.test(value);
}

function securityText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

function sensitiveControl(text: string): boolean {
  const value = securityText(text);
  return riskyControls.test(value.replace(/\s+/g, '')) || riskyEnglish.test(value) || genericCommit.test(value);
}

function visibleName(value: unknown): value is string {
  return printable(value, 80) && !machineTarget.test(securityText(value)) && !locationOnly.test(value) &&
    !/^[\s\d.,，()（）+-]+$/.test(value);
}

function safeQuery(value: unknown): value is string {
  return printable(value, 120) && !secret.test(securityText(value)) &&
    !/^(?:[a-z][a-z0-9+.-]*:\/\/|intent:|javascript:)/i.test(securityText(value));
}

function visibleLabel(value: unknown): value is string {
  if (!printable(value, 80)) return false;
  if (/^(?:[0-9]{1,4}|[＋+−×÷=.%*/-])$/.test(value)) return true;
  return visibleName(value);
}

function hasKeys(object: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(object).length === keys.length && keys.every(key => Object.prototype.hasOwnProperty.call(object, key));
}

function validStep(step: unknown): step is DeviceStep {
  if (!isRecord(step)) return false;
  switch (step.op) {
    case 'tap':
      return hasKeys(step, ['op', 'label']) && visibleLabel(step.label) && !sensitiveControl(step.label) && !secret.test(securityText(step.label));
    case 'scroll':
      return hasKeys(step, ['op', 'direction']) && (step.direction === 'up' || step.direction === 'down');
    case 'back':
      return hasKeys(step, ['op']);
    case 'searchText':
      return hasKeys(step, ['op', 'text']) && safeQuery(step.text);
    default:
      return false;
  }
}

export function isDeviceAction(value: unknown): value is DeviceAction {
  return isRecord(value) && hasKeys(value, ['type', 'app', 'steps']) && value.type === 'device' &&
    visibleName(value.app) && Array.isArray(value.steps) && value.steps.length <= maxSteps &&
    Array.from(value.steps).every(validStep);
}

const launch = /^(?:打开|启动|进入|切换到)\s*/;
const askForStep = /^(?:点击|点按|点一下|轻触|轻点|点开|点|向[上下]|往[上下]|[上下]滑|滚动|返回|退回|(?:在)?搜索框(?:中|里|内)?(?:输入|填写))/;
const joiner = /(?:[，,、；;。]\s*(?:(?:然后|接着|随后|再|并且|并)\s*)?|(?:然后|接着|随后)|(?:并且|并|再)(?=点击|点按|点开|点一下|轻触|轻点|向|往|上滑|下滑|滚动|返回|打开|启动|搜索|输入|填写|在|提交|发送|转账|支付|登录))/;
const extraInstructions = /然后|接着|随后|顺便|帮我|点击|点按|滑动|滚动|返回上一|切换到|发给|发(?:消息|短信|邮件|微信)|发送|输入|填写|新建|创建|查找|查看(?!器)|执行|并且|再去|操作一下|关掉|关闭|调高|调低|把.+|设(?:定|置)(?:一个|闹钟)|设个|叫醒|拍(?:一|个|张|照|摄)|录(?:一|个|段|视频|音)|看(?:看|一下|照片)|播(?:放(?!器|列表)|一首)|听(?:听|一首)|删掉|搜一下|(?:打开|启动).+/;
const looksLikeOperation = /^(?:打开|启动|进入|切换到|点击|点按|输入|填写|发送|转账|支付|删除|搜索|导航|向[上下]|返回)/;
const legacyLaunch = /^(?:打开|进入|查看|开启)\s*(?:(?:手机|系统|安卓)的?)?(?:(?:Wi[-\s]?Fi|WLAN|无线网络|无线局域网|蓝牙|显示|亮度|网络)\s*(?:的)?(?:设置(?:页面|页|界面)?)?|设置(?:页面|页|界面)?|拨号盘)$/i;

function unquote(value: string): string {
  const pairs: Record<string, string> = { '“': '”', '「': '」', '『': '』', '"': '"', "'": "'" };
  const trimmed = value.trim();
  return pairs[trimmed[0]] === trimmed[trimmed.length - 1] && trimmed.length >= 2 ? trimmed.slice(1, -1).trim() : trimmed;
}

function label(value: string): string {
  const text = value.trim().replace(/^(?:名为|写着|文字为)\s*/, '');
  return unquote(text.replace(/([”」』"'])\s*(?:按钮|标签|选项|图标)$/, '$1'));
}

/** Used only for device proposals. An ordinary question about a sensitive topic can still be answered. */
export function sensitiveDeviceRequest(command: string): boolean {
  const value = securityText(command).replace(/^(?:(?:请你?|帮我|给我|替我|我(?:想要?|要))\s*)+/, '');
  // A user can launch a named app to operate it themselves, including a password manager.
  if (/^(?:打开|启动|进入)\s*(?:支付宝|Apple Pay|密码管理器|Password Manager)[。！!]?$/i.test(value)) return false;
  return riskyControls.test(value.replace(/支付宝/g, '').replace(/\s+/g, '')) || riskyEnglish.test(value) ||
    secret.test(value) || /给.{1,30}发(?:消息|短信|微信|邮件)|发(?:消息|短信|微信|邮件)给|发给.{1,30}|打电话给|对外提交/.test(value);
}

export const manualDeviceGuidance = sensitiveReply;

function parseStep(part: string): DeviceStep[] | undefined {
  const instruction = part.trim();
  if (/^(?:返回|退回)(?:上一(?:页|级|层|步))?$/.test(instruction)) return [{ op: 'back' }];
  const scroll = instruction.match(/^(?:(?:向|往)?([上下])(?:滚动|滑动|滑|滚)(?:一下|一屏|一页)?|(?:滚动|滑动)(?:向|到)?([上下]))$/);
  if (scroll) return [{ op: 'scroll', direction: (scroll[1] || scroll[2]) === '上' ? 'up' : 'down' }];
  const input = instruction.match(/^(?:在)?搜索框(?:里|中|内)?(?:输入|填写)\s*[:：]?\s*(.+)$/);
  if (input) return [{ op: 'searchText', text: unquote(input[1]) }];
  const search = instruction.match(/^搜索\s*[:：]?\s*(.+)$/);
  if (search) return [{ op: 'tap', label: '搜索' }, { op: 'searchText', text: unquote(search[1]) }];
  const verb = instruction.match(/^(?:点击|点按|点一下|轻触|轻点|点开|点)\s*[:：]?\s*/);
  if (!verb) return;
  const target = instruction.slice(verb[0].length);
  if (!target || /然后|接着|随后|并且|再(?:点|去|输入)|按回车|把.+|(?:输入|填写).+/.test(target)) return;
  return [{ op: 'tap', label: label(target) }];
}

export function localDeviceRequest(command: string, lastAssistant: string, lastUser: string): Proposal | undefined {
  let text = command.trim().replace(/[。！!？?]+$/, '').trim();
  if (lastAssistant === appQuestion && visibleName(text) && !looksLikeOperation.test(text)) {
    text = '打开' + text + (askForStep.test(lastUser) ? '，' + lastUser : '');
  }
  // The user explicitly requested an external app. Keep its search steps inside that app.
  const mapOrBrowser = text.match(/^(?:打开|启动|进入)(地图|浏览器)(?:查找|查看|查一下|查)\s*(.+)$/);
  if (mapOrBrowser) text = '打开' + mapOrBrowser[1] + '，搜索' + mapOrBrowser[2];
  const browser = text.match(/^(?:用|使用)(?:手机)?浏览器(?:搜索|查找|查一下)\s*(.+)$/);
  if (browser) text = '打开浏览器，搜索' + browser[1];
  const inApp = text.match(/^在(.+?)(?:里|中|内)(?:面)?\s*搜索(.+)$/);
  if (inApp && inApp[1] !== '地图') text = '打开' + inApp[1] + '，搜索' + inApp[2];
  let parts = text.split(joiner).map(s => s.trim());
  if (!launch.test(parts[0])) {
    if (askForStep.test(parts[0])) return { text: sensitiveDeviceRequest(text) ? sensitiveReply : appQuestion };
    if (parts.length > 1 && looksLikeOperation.test(parts[0]) && parts.slice(1).some(p => looksLikeOperation.test(p))) return { text: explain };
    return;
  }
  if (parts.length === 1 && legacyLaunch.test(text)) return;
  const first = parts[0].replace(launch, '').trim();
  const inlineStep = first.match(/^(.+?)\s*((?:在)?搜索框(?:里|中|内)?(?:输入|填写).+|搜索.+|点击.+|点按.+)$/);
  if (inlineStep) parts = ['打开' + inlineStep[1], inlineStep[2], ...parts.slice(1)];
  if (sensitiveDeviceRequest(text)) return { text: sensitiveReply };
  const app = unquote(parts[0].replace(launch, '').trim().replace(/(?:这个应用|这个软件|\s+App)$/i, ''));
  if (!app || /^(?:应用|软件|一个应用|app)$/i.test(app)) return { text: appQuestion };
  const appField = parts[0].replace(launch, '').trim();
  const literalName = appField !== unquote(appField);
  if (!visibleName(app) || (!literalName && extraInstructions.test(app)) || /[，。；：:!?！？]/.test(app) || parts.some(p => !p)) return { text: explain };
  const steps: DeviceStep[] = [];
  for (const part of parts.slice(1)) {
    const parsed = parseStep(part);
    if (!parsed) return { text: explain };
    if (parsed.some(step => step.op === 'tap' && sensitiveControl(step.label))) return { text: sensitiveReply };
    steps.push(...parsed);
  }
  if (steps.length > maxSteps) return { text: '每次最多可确认八步应用内操作，请将这条指令拆开。' };
  const action: DeviceAction = { type: 'device', app, steps };
  if (!isDeviceAction(action)) return { text: explain };
  return {
    text: steps.length ? '请核对「' + app + '」中的操作步骤，确认后开始。' : '确认后打开「' + app + '」。',
    action,
  };
}
