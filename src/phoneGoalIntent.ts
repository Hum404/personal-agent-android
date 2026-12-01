import type { DeviceApp } from './deviceControl';
import { parseBrowseGoal } from './browsePhoneGoal.ts';

const politePrefix = /^(?:(?:请你?|帮我|替我|给我|我想(?:让你)?|麻烦你?)\s*)+/;

export function rulesOutPhoneExecution(input: string): boolean {
  const request = input.trim().replace(politePrefix, '');
  return /^(?:不要|别|不用|无需|取消|解释|如何|为什么|怎么|怎样|教我|告诉我(?:如何|怎么)|(?:do not|don't|explain|how do|how can)\b)/i.test(request);
}

// Only extract the launcher name here. The device-side goal parser decides
// whether the *whole* requested action can run as a public browsing task.
export function browsePhoneRequest(input: string): { goal: string; app: string } | null {
  const goal = input.trim();
  if (!goal || goal.length > 180 || rulesOutPhoneExecution(goal)) return null;
  const request = goal.replace(politePrefix, '');
  const command = request.replace(/^(?:打开|启动|进入|使用|前往|看看|查看|在|用|去)\s*[,，、:：；;]?\s*/, '');
  const delimited = command.match(/^([^，,。；;！？?：:、]{1,38}?)(?:\s*(?:这个)?(?:应用|软件|App))?(?:里(?:面)?|中|内|上)?\s*[,，、：:；;]/i);
  const implicit = command.match(/^([^，,。；;！？?：:、]{1,38}?)(?:\s*(?:这个)?(?:应用|软件|App))?(?:里(?:面)?|中|内|上)?\s*(?=[，,、：:；;]|(?:的)?菜单|搜|查|找|对比|比较|比一比|看|列出|选出|哪个|哪款|最便宜)/i);
  for (const capture of [delimited,implicit]) {
    const app = capture?.[1].trim();
    if (app && parseBrowseGoal(goal, app)) return {goal, app};
  }
  return null;
}

// Opening the goal editor has no device effect. Launch requires the user's choice
// of an installed app and an explicit start in that editor.
export function phoneGoalRequest(input: string): { goal: string; app?: string } | null {
  const goal = input.trim();
  if (!goal || goal.length > 360 || rulesOutPhoneExecution(goal)) return null;
  const command = goal.replace(politePrefix, '')
    .replace(/[。！!？?]+$/, '');
  const explicit = command.match(/^(?:手机\s*Agent|(?:直接)?(?:操控|操作)手机|在(?:我的)?手机上)[，,:：\s]*(.*)$/i);
  const text = explicit?.[1] || command;
  const browse = browsePhoneRequest(explicit?.[1] || goal);
  if (browse) return browse;
  // Keep explicit manual steps and the dedicated in-chat location/search flows.
  if (!explicit && /[，,、；;]\s*(?:再|然后)?\s*(?:点击|点按|向下滚动|向上滚动|返回上一页|在搜索框)/.test(text)) return null;
  if (!explicit && /^(?:在地图(?:里|上|中)?|在浏览器(?:里|上|中)?|地图(?:查|搜))/.test(text)) return null;

  const stopwatch = /^(?:(?:打开|去|进入)(?:手机|系统)?(?:时钟|Clock)[，,]?\s*(?:并且?|然后|再)?\s*)?(?:启动|开始|暂停)(?:时钟(?:里|中|的)的?)?秒表(?:计时)?$/i;
  if (stopwatch.test(text)) return { goal: explicit?.[1] || goal, app: '时钟' };
  const named = [
    /^(?:找到|寻找|查看)(.{1,26}?)(?:里面的|里的|中的|内的).+$/,
    /^(?:打开|去|进入|找到)(时钟|Clock|相册|音乐|文件|设置)的[^？?，。]{1,30}$/i,
    /^(?:在|到|去|进|进入)(.{1,30}?)(?:应用)?(?:里面|里|中|上|内)\s*[，,]?\s*(?:帮我|替我)?(?:找到|找|查|看|打开|切换|进入|浏览|去|前往|定位|确认|看看|显示|跳转|选中|启动|开始|暂停).+$/,
    /^(?:打开|去|进入|切换到|前往)(.{1,26}?)[，,]\s*(?:帮我|然后|再)?(?:找到|找一下|切换到|进入|去|看|查看|定位|前往|浏览|确认).+$/,
    /^(?:打开|去|进入|切换到|前往|找到|查看)(.{1,26}?)(?:的|里的|中的)(.{1,36}?)(?:标签页?|页面|页|界面|选项卡|栏目|标签)$/,
    /^(?:把|将)(.{1,26}?)(?:切到|切换到|打开到).+$/,
    /^(?:打开|进入|去|找到)(时钟|Clock)(?:里的|里)?(?:闹钟|时钟|世界时钟|计时器|定时器|秒表|stopwatch|timer|alarms?)$/i,
    /^(?:go to|find|open|show) (?:the )?.+? (?:in|inside) (?:the )?(.+?)(?: app)?$/i,
  ];
  for (const form of named) {
    const app = text.match(form)?.[1]?.trim();
    if (app && !/[。！？?，,；;]/.test(app)) return { goal: explicit?.[1] || goal, app };
  }
  const scoped = text.match(/^(?:在|用|使用|通过)(.{1,26}?)(?:这个)?(?:应用|软件|App)(?:里面|里|中|上|内)?\s*[,，]?\s*\S+/i) ??
    text.match(/^(?:在|用|使用)(计算器|计算機|Calculator)(?:里面|里|中|上|内)?\s*(?:算|计算|求|显示|把|将|输入|求出|得出)\S*/i) ??
    text.match(/^(?:在|到)(.{1,26}?)(?:里面|里|中)\s*(?:帮我|替我)?(?:把|将|调到|调成|调为|开启|启用|关闭|切成|换成|算出|算一下|排列|排序|展开|收起|旋转|放大|缩小|选择|增加|减少)\S+/) ??
    text.match(/^(?:打开|进入)(.{1,26}?)[，,]\s*(?:帮我|然后)?(?:把|将|调到|调成|开启|启用|关闭|算出|计算|排序|展开|收起|旋转|放大|缩小|选择)\S+/) ??
    text.match(/^(?:in|using) (?:the )?(.{1,30}?) app\s*,\s*\S+/i);
  if (scoped && !/[。！？?，,；;]/.test(scoped[1])) return { goal: explicit?.[1] || goal, app: scoped[1].trim() };
  return explicit ? { goal: explicit[1]?.trim() || '' } : null;
}

// A launcher name establishes the scope independently of the verb that follows.
// Ambiguous or unknown labels are left to the chat/selection flow.
export function explicitLauncherName(input: string): string | undefined {
  const command = input.trim().replace(politePrefix, '');
  const match = command.match(/^(?:在|用|使用)([^，。！？,?]{1,30}?)(?:里面|里|中|内)\s*[,，]?\s*\S+/) ??
    command.match(/^(?:打开|启动|进入|前往|去)\s*[,，]?\s*([^，,。；;！？?]{1,30}?)(?:这个)?(?:应用|软件|App)?\s*[,，；;]\s*\S+/i) ??
    command.match(/^(?:please )?.+?\s+(?:in|using) (?:the )?([a-z][a-z\d '-]{0,30}?)(?: app)?[.!]?$/i);
  return match?.[1].trim();
}

export async function resolvePhoneGoalRequest(input: string, listApps?: () => Promise<{ label: string }[]>) {
  const known = phoneGoalRequest(input);
  if (known || !listApps) return known;
  const goal = input.trim();
  if (!goal || goal.length > 180 || /怎么|如何|为什么|[?？]|[，,、；;]\s*(?:再|然后)?\s*(?:点击|点按|向下滚动|向上滚动|返回|在搜索框)/.test(goal)) return null;
  const app = explicitLauncherName(goal);
  if (!app || /^(?:地图|浏览器|maps|browser)$/i.test(app)) return null;
  try {
    const installed = await listApps();
    const matches = installed.filter(item => item.label.trim().toLowerCase() === app.toLowerCase());
    return matches.length === 1 ? { goal, app: matches[0].label } : null;
  } catch { return null; }
}

const commonApps = [
  { labels: ['时钟', '時鐘', 'clock', 'desk clock', 'google clock'],
    packages: ['com.google.android.deskclock', 'com.android.deskclock', 'com.sec.android.app.clockpackage'] },
  { labels: ['计算器', '計算器', '計算機', 'calculator'],
    packages: ['com.android.calculator2', 'com.google.android.calculator'] },
  { labels: ['哔哩哔哩', '嗶哩嗶哩', 'b站', 'bilibili', '哔哩哔哩hd', 'bilibili hd', '哔哩哔哩国际版'],
    packages: ['tv.danmaku.bili', 'tv.danmaku.bilibilihd', 'com.bilibili.app.in', 'com.bilibili.app.blue'] },
  { labels: ['肯德基', '肯德基宅急送', 'kfc', 'kfc中国', 'kfc china'],
    packages: ['com.yek.android.kfc.activitys', 'com.yumc.kfc.superapp'] },
];
const normalize = (name: string) => name.trim().normalize('NFKC').toLowerCase();

export function matchPhoneApps(apps: DeviceApp[], name: string): DeviceApp[] {
  const wanted = normalize(name);
  if (!wanted) return [];
  const byPackage = apps.filter(app => normalize(app.packageName) === wanted);
  if (byPackage.length) return byPackage;
  const family = commonApps.find(group => group.labels.includes(wanted));
  return apps.filter(app => normalize(app.label) === wanted ||
    (family && (family.labels.includes(normalize(app.label)) || family.packages.includes(app.packageName))));
}
