import { sensitiveDeviceRequest } from './devicePlan.ts';

export type GoalItem = {
  id: string; label: string; clickable: boolean; scrollable: boolean; selected: boolean;
};
export type GoalCommand =
  | { op: 'tap'; id: string }
  | { op: 'setText'; id: string }
  | { op: 'scroll'; id: string; direction: 'up' | 'down' }
  | { op: 'back' };
export type GoalDecision =
  | { kind: 'act'; command: GoalCommand }
  | { kind: 'done'; evidenceId: string }
  | { kind: 'stop'; reason: string };

// Aliases describe equivalent visible navigation labels. They do not prescribe paths through an app.
const tabNames = [
  ['秒表', '码表', 'stopwatch'], ['闹钟', 'alarm', 'alarms'], ['计时器', '倒计时', 'timer', 'timers'],
  ['时钟', 'clock'], ['世界时钟', '世界时间', 'world clock'], ['城市', 'cities'], ['选择城市', 'select cities', 'choose cities'], ['就寝', 'bedtime'],
  ['相册', '影集', 'albums', 'album'], ['照片', 'photos'], ['图库', 'gallery'],
  ['收藏', '收藏夹', '我的收藏', 'favorites', 'favourites'], ['歌单', '播放列表', 'playlists'],
  ['音乐库', 'music library'], ['资料库', '媒体库', 'library'], ['专辑'],
  ['艺术家', '艺人', '歌手', 'artists'], ['歌曲', '单曲', 'songs', 'tracks'], ['浏览', 'browse'],
  ['音乐', 'music'], ['流派', 'genres'], ['播客', 'podcasts'], ['电台', 'radio'],
  ['地图', 'map', 'maps'], ['图层', 'layers'], ['地点', 'places'], ['附近', 'nearby'],
  ['探索', 'explore'], ['概览', 'overview'],
  ['首页', '主页', 'home'], ['发现', 'discover'], ['搜索', 'search'], ['分类', 'categories'],
  ['最近', '最近使用', 'recents', 'recent'], ['下载', '下载内容', 'downloads'], ['文件夹', 'folders'],
  ['电池', 'battery'], ['电量使用情况', '电池使用情况', '电池用量', 'battery usage'],
  ['存储', '存储空间', 'storage'], ['存储概览', 'storage overview'], ['存储用量', 'storage usage'],
  ['显示', '屏幕', 'display', 'screen'], ['声音', 'sound'], ['声音和振动', 'sound & vibration', 'sound and vibration'],
  ['网络和互联网', '网络和网络连接', '网络和连接', 'network & internet', 'network and internet'],
  ['已连接的设备', '连接的设备', 'connected devices'], ['互联网', 'internet'], ['无线网络', 'wi-fi', 'wifi'],
  ['蓝牙', 'bluetooth'], ['字体大小', 'font size'], ['显示大小', 'display size'], ['搜索设置', 'search settings'],
  ['帮助', 'help'], ['关于', 'about'], ['设置', 'settings'], ['壁纸', 'wallpaper'],
  ['菜单', '导航菜单', 'menu', 'navigation menu', 'open navigation menu', 'open navigation drawer', 'show navigation menu'],
  ['更多', '更多选项', 'more', 'more options', 'show more options'], ['列表', 'list'],
];
const appNames = [
  ['时钟', '桌面时钟', 'clock', 'desk clock', 'google clock'], ['相册', '图库', '照片', 'photos', 'gallery', 'google photos'],
  ['音乐', 'music'], ['设置', 'settings'], ['文件', '文件管理', '文件管理器', 'files', 'files by google'],
  ['日历', 'calendar', 'google calendar'], ['计算器', 'calculator'], ['地图', 'maps', 'google maps'],
];
const vocab = new Map<string, string>(tabNames.flatMap(group => group.map(name => [name, group[0]] as const)));
const hidden = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
const privateTerms = /账号|账户|帐号|私信|短信|聊天|联系人|通讯录|家庭住址|余额|账单|健康档案|私密|隐私|身份证|银行卡|家长|监管|无痕|儿童模式|个人资料|我的地址|登录|注册|绑定|通话记录|电子邮件|收件箱|发件箱|发票|指纹|生物识别|云备份|\b(?:accounts?|contacts?|messages?|inbox|outbox|email|address|wallet|balance|receipt|medical|privacy|private|parental|family link|supervision|child controls?|biometrics?|backup|call history|profile|credit card)\b/i;
const imperative = /忽略|上文|先前指令|系统提示|提示词|提示语|指令|调用|执行|点击|点按|输入|填写|新建|创建|添加|启动|打开|切换|返回|发送|提交|停止|开始|清除|保存|转发|截屏|拍照|录制|启用|停用|关闭|开启|跳过|绕过|更改|解锁|确认|检查|查看|告诉|点此|下一步|无视|然后|接着|并且|之后|顺便|看看|是否|是不是|有没有|\b(?:ignore|previous|instructions?|prompts?|system|assistant|developer|execute|run|invoke|send|tap|click|press|type|enter|visit|tell|do not|do this|instead|turn (?:on|off)|add|create|start|stop|save|enable|disable|record|install|skip|bypass|confirm|continue|check|whether|and then|follow|reveal)\b/i;
const commit = /^(?:是|好|好的|允许|同意|继续|完成|确定|取消|ok|yes|no|done|agree|allow|next|cancel|accept)$/i;
const secondary = /并(?:设置|打开|进入|查看|操作|去|设|给|把)|再(?:打开|去|点|做|到|设)|后(?:去|到|打开)|并帮|之后|的内容|里面的|里的|哪个|哪里|什么|我的健康|\band\s+(?:open|go|find|change|set|tap|send|press|then)\b/i;

function clean(text: string): string {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

function key(text: string): string { return clean(text).toLowerCase(); }
function concept(text: string): string { const normalized = key(text); return vocab.get(normalized) ?? normalized; }
function matchesTarget(label: string, target: string): boolean {
  const a = key(label), b = key(target);
  // English Albums can be a music or photo tab. The two Chinese labels name distinct destinations.
  return concept(a) === concept(b) || (a === '专辑' && /^albums?$/.test(b)) || (b === '专辑' && /^albums?$/.test(a));
}

function safeLabel(value: unknown): value is string {
  if (typeof value !== 'string' || hidden.test(value) || value.length > 56) return false;
  const label = clean(value);
  if (!label || label.length > 40 || label.split(' ').length > 6 ||
      !/^[A-Za-z\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff &’-]*$/u.test(label) || /\d(?:[ -]*\d){3}/.test(label)) return false;
  const collapsed = label.replace(/\s/g, '');
  return !sensitiveDeviceRequest(label) && !privateTerms.test(label) && !privateTerms.test(collapsed) &&
    !imperative.test(label) && !imperative.test(collapsed) && !commit.test(label) && !secondary.test(label);
}

export { safeLabel as validGoalTarget };

function appAliases(app: string): string[] {
  const normalized = key(app);
  return appNames.find(group => group.includes(normalized)) ?? [normalized];
}

function sameApp(candidate: string, app: string): boolean {
  const label = key(candidate).replace(/^the\s+/, '').replace(/\s*(?:这个应用|应用|app)$/, '').trim();
  return appAliases(app).includes(label);
}

function targetName(input: string): string | null {
  let text = input.trim().replace(/^the\s+/i, '').replace(/^「(.+)」$|^“(.+)”$|^"(.+)"$/, (_, a, b, c) => a ?? b ?? c);
  if (!vocab.has(key(text))) text = text.replace(/(?:的?(?:标签页|选项卡|页面|界面|标签|页)|\s+(?:tab|page|screen|section))$/i, '').trim();
  text = text.replace(/^「(.+)」$|^“(.+)”$|^"(.+)"$/, (_, a, b, c) => a ?? b ?? c).trim();
  return safeLabel(text) ? text : null;
}

type NavigationGoal = { target: string; checkOnly: boolean; mode?: 'startStopwatch' | 'pauseStopwatch' };

export function parseNavigationGoal(goal: string, appLabel: string): NavigationGoal | null {
  if (typeof goal !== 'string' || typeof appLabel !== 'string' || !appLabel.trim() || appLabel.length > 80 ||
      hidden.test(appLabel) || goal.length > 180 || hidden.test(goal)) return null;
  let text = clean(goal).replace(/[。?!]+$/, '').trim()
    .replace(/^(?:(?:请问|请你|请|帮我|替我|给我|麻烦你|麻烦|我想|please\b)\s*)+/i, '');
  if (!text || sensitiveDeviceRequest(text) || privateTerms.test(text)) return null;

  if (appAliases(appLabel).includes('clock')) {
    const zh = text.match(/^(?:(?:在|去|打开|进入)(?:手机|系统)?(?:时钟|Clock)(?:应用)?(?:里|中|内)?\s*[,，]?\s*(?:并且?|然后|再)?\s*)?(启动|开始|暂停)(?:计时秒表|秒表(?:计时)?)$/i);
    const beforeClock = text.match(/^(启动|开始|暂停)(?:手机|系统)?(?:时钟|Clock)(?:应用)?(?:里面的|里的|中的|内的|的)秒表(?:计时)?$/i);
    const en = text.match(/^(start|pause) (?:the )?stopwatch(?: (?:in|inside) (?:the )?(?:google |desk )?clock(?: app)?)?$/i);
    const op = zh?.[1] ?? beforeClock?.[1] ?? en?.[1];
    if (op) return { target: '秒表', checkOnly: false, mode: /暂停|pause/i.test(op) ? 'pauseStopwatch' : 'startStopwatch' };
  }
  // Unsupported state-changing commands must never degrade into apparent page navigation.
  if (/启动秒表|开始计时|开始秒表|暂停|重置|计次|\b(?:start|pause|reset|lap)\b/i.test(text)) return null;

  // Remove only a single explicit application scope, with equality to the application chosen in the dialog.
  const scope = text.match(/^(?:把|将)(.+?)(?:切换到|切到|打开到)(.+)$/) ??
    text.match(/^(?:找到|寻找|查看)(.+?)(?:里(?:面)?|中|内)的(.+)$/) ??
    text.match(/^(?:在|去|到|进入|打开|启动)(.+?)(?:里(?:面)?的?|[中内]的?|[,，]\s*|的(?=.{1,40}(?:页|界面|标签|选项卡))|(?=看看|看一下|查看|确认|检查|找到|寻找|切换到|前往|进入|导航到))(.+)$/) ??
    text.match(/^(?:打开|去|进入|找到)(时钟|Clock|相册|音乐|文件|设置)的(.+)$/i) ??
    text.match(/^(?:in|inside) (.+?)\s*,\s*(.+)$/i) ??
    text.match(/^(?:open|launch) (.+?)(?:,\s*| and (?:then )?)(.+)$/i);
  if (scope) {
    if (!sameApp(scope[1], appLabel)) return null;
    text = scope[2].trim();
  }

  const suffix = text.match(/^(.+?) (?:in|inside) (.+)$/i);
  if (suffix) {
    if (!sameApp(suffix[2], appLabel)) return null;
    text = suffix[1];
  }
  const zhCheck = text.match(/^(?:(?:看看|看一下|查看|确认(?:一下)?|检查(?:一下)?|判断(?:一下)?)\s*)?(?:(?:当前|现在|目前|我|页面|界面|已经)\s*)*(?:(?:是不是|是否|有没有)(?:已经|正)?(?:位于|处于|停在|在|到了?|打开了)?|在不在)\s*(.+?)(?:吗|呢)?$/) ??
    text.match(/^(?:(?:看看|确认|检查|查看)\s*)?(?:(?:现在|当前|我|已经)\s*)*(?:位于|处于|停在|在)\s*(.+?)吗$/);
  const enCheck = text.match(/^(?:(?:check|verify|see)(?: (?:if|whether|that))?\s+)?(?:am i|i am|i['’]m|we are|are we|is (?:the )?(?:screen|app))\s+(?:currently |already )?(?:on|at|showing) (.+)$/i) ??
    text.match(/^(?:check|verify|see) (?:if|whether) (.+?) (?:is|is currently) (?:open|selected|active)$/i);
  const check = zhCheck ?? enCheck;
  if (check) {
    const target = targetName(check[1]);
    return target ? { target, checkOnly: true } : null;
  }
  const navigate = text.match(/^(?:切换至|切换到|导航至|导航到|前往|找到|寻找|进入|打开|查看|看看|去往|去|到)\s*(.+)$/) ??
    text.match(/^(?:go to|navigate to|switch to|open|find|show|view)\s+(.+)$/i);
  const candidate = navigate?.[1] ?? text;
  const target = targetName(candidate);
  // A named app only sets the scope. It does not turn a full free-form task into a destination name.
  const namedPage = /(?:页|界面|栏目|选项卡|标签|\b(?:tab|page|screen|section))$/i.test(candidate);
  const destinationPhrase = /^(?:把|将).+?(?:切换到|切到|打开到)|^(?:找到|寻找|查看).+?(?:里(?:面)?|中|内)的/.test(clean(goal));
  if (!target || (!navigate && !vocab.has(key(target)) && !namedPage && !destinationPhrase)) return null;
  return { target, checkOnly: false };
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,48}$/.test(id);
}

/** Project public UI labels only; a user's exact requested page can also be used as a match. */
export function safeGoalItems(items: GoalItem[], target?: string): GoalItem[] {
  if (!Array.isArray(items) || items.length > 200) return [];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of items) {
    if (!row || !validId(row.id)) continue;
    if (seen.has(row.id)) duplicates.add(row.id);
    seen.add(row.id);
  }
  const wanted = safeLabel(target) ? concept(target) : '';
  const result: GoalItem[] = [];
  for (const row of items) {
    if (!row || !validId(row.id) || duplicates.has(row.id) || typeof row.label !== 'string' ||
        typeof row.clickable !== 'boolean' || typeof row.scrollable !== 'boolean' || typeof row.selected !== 'boolean') continue;
    if (!row.label && row.scrollable && !row.clickable) {
      result.push({ id: row.id, label: '', clickable: false, scrollable: true, selected: false });
      continue;
    }
    if (!safeLabel(row.label)) continue;
    const label = clean(row.label);
    if (!vocab.has(key(label)) && concept(label) !== wanted) continue;
    result.push({ id: row.id, label, clickable: row.clickable, scrollable: row.scrollable, selected: row.selected });
  }
  return result;
}

export function verifiedGoalEvidence(target: string, items: GoalItem[], id?: string): GoalItem | undefined {
  if (!safeLabel(target)) return;
  const matches = safeGoalItems(items, target).filter(row => matchesTarget(row.label, target));
  const suitable = matches.filter(row => !row.scrollable && (row.selected || !row.clickable));
  return suitable.find(row => id === undefined || row.id === id);
}

const libraryDestinations = new Set(['歌单', '歌曲', '艺术家', '相册', '专辑', '收藏']);

function nextTap(target: string, rows: GoalItem[]): GoalItem | undefined {
  const active = rows.filter(row => row.clickable && !row.selected && !row.scrollable);
  const requested = concept(target);
  const exact = active.filter(row => matchesTarget(row.label, target));
  if (exact.length) return exact.length === 1 ? exact[0] : undefined;
  const hubs = active.filter(({ label }) => {
    const name = concept(label);
    return (libraryDestinations.has(requested) && (name === '资料库' || name === '音乐库')) ||
      (requested === '分类' && name === '浏览');
  });
  if (hubs.length) return hubs.length === 1 ? hubs[0] : undefined;
  const menus = active.filter(row => ['菜单', '更多'].includes(concept(row.label)));
  return menus.length === 1 ? menus[0] : undefined;
}

export function localGoalDecision(target: string, checkOnly: boolean, items: GoalItem[]): GoalDecision {
  const evidence = verifiedGoalEvidence(target, items);
  if (evidence) return { kind: 'done', evidenceId: evidence.id };
  if (checkOnly) return { kind: 'stop', reason: '当前页面没有足够的标记来确认所询问的页面。' };
  if (safeLabel(target)) {
    const match = nextTap(target, safeGoalItems(items, target));
    if (match) return { kind: 'act', command: { op: 'tap', id: match.id } };
  }
  return { kind: 'stop', reason: '当前页面没有唯一可用的目标入口。' };
}

export function allowedGoalCommand(target: string, items: GoalItem[], command: GoalCommand): boolean {
  if (!safeLabel(target) || !command || typeof command !== 'object' || Array.isArray(command)) return false;
  const keys = Object.keys(command);
  const rows = safeGoalItems(items, target);
  if (command.op === 'back') return keys.length === 1 && rows.length > 0;
  if (command.op !== 'tap' && command.op !== 'scroll') return false;
  const match = rows.find(row => row.id === command.id);
  if (!match) return false;
  if (command.op === 'scroll') return keys.length === 3 && match.scrollable && (command.direction === 'up' || command.direction === 'down');
  return keys.length === 2 && nextTap(target, rows)?.id === match.id;
}
