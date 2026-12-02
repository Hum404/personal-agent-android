import { literalEdit } from './interactiveGoalPolicy.ts';
import { adbGoalBridge, type AdbControl, type PhoneBackend } from './phoneBackend.ts';
import type { DeviceApp, DeviceTaskStatus } from './deviceControl';
import { describePhoneGoal, runPhoneGoal, type GoalBridge, type GoalPlanner, type GoalResult } from './phoneGoal.ts';
import { explicitLauncherName, matchPhoneApps, phoneGoalRequest } from './phoneGoalIntent.ts';
import type { BrowseCheckpoint } from './browsePhoneGoal.ts';

export type ChatPhoneDevice = GoalBridge & {
  getApps(): Promise<DeviceApp[]>;
  getTaskStatus(): Promise<DeviceTaskStatus>;
  isAccessibilityEnabled(): Promise<boolean>;
  openAccessibilitySettings(): Promise<void>;
  startTask(packageName: string, steps: []): Promise<void>;
};

type AppReview = { backend?: PhoneBackend; goal: string; app: DeviceApp; modelName: string | null; message: string };
export type ChatPhoneApproval = AppReview & { kind: 'approval'; offerResumeVisible?: true };
export type ChatPhonePermission = AppReview & { kind: 'permission' };
export type ChatPhoneChoice = { kind: 'choose'; goal: string; candidates: DeviceApp[]; message: string };
export type ChatPhonePreparation = ChatPhoneApproval | ChatPhonePermission | ChatPhoneChoice | { kind: 'blocked'; message: string };

type Transport = { backend?: PhoneBackend; adb?: AdbControl | null };
type PreparationOptions = Transport & {
  goal: string;
  app?: string;
  previousApp?: DeviceApp | null;
  device: ChatPhoneDevice | null;
  modelName?: string | null;
  signal?: AbortSignal;
};

function launchName(goal: string): string {
  const command = goal.trim().replace(/^(?:(?:请你?|帮我|替我|给我|麻烦你?)\s*)+/, '').replace(/[。！!]+$/, '');
  return (command.match(/^(?:打开|启动|进入)\s*([^，。；;！？?,]{1,48}?)\s*(?:应用|App)?$/i) ??
    command.match(/^(?:open|launch) (?:the )?([a-z0-9 .'-]{1,48}?)(?: app)?$/i))?.[1] ?? '';
}
function isLaunch(goal: string, app: DeviceApp) { return matchPhoneApps([app], launchName(goal)).length === 1; }

function similarName(name: string, label: string) {
  const term = name.trim().toLowerCase(), other = label.trim().toLowerCase();
  return term.length >= 2 && other.length >= 2 && (other.includes(term) || term.includes(other));
}

function currentReference(name?: string) {
  return !name?.trim() || /^(?:这个应用|这个软件|该应用|上一个应用|刚才的应用|它|this app|same app)$/i.test(name.trim());
}

export function resolveChatPhoneFollowup(input: string, previous?: { app: DeviceApp; goal: string } | null):
    { app: string; goal: string } | null {
  if (!previous?.app || input.length > 180) return null;
  const text = input.trim().replace(/[。！!]+$/, '').replace(/^(?:(?:请你?|帮我|那就|那|现在|然后|接着|先|再)\s*)+/, '');
  const { app, goal: last } = previous;
  if (matchPhoneApps([app], '时钟').length && /秒表|stopwatch/i.test(last)) {
    if (/^(?:把它|把秒表)?(?:暂停|停下)(?:它|秒表|一下|来)?(?:吧)?$|^pause (?:it|the stopwatch)$/i.test(text))
      return { app: app.packageName, goal: '暂停秒表' };
    if (/^(?:让它)?(?:继续|恢复|重新开始)(?:计时|秒表|运行)(?:吧)?$|^resume (?:it|the stopwatch)$/i.test(text))
      return { app: app.packageName, goal: '启动秒表' };
  }
  const sameApp = text.match(/^(?:在)?(?:刚才的应用|上一个应用|这个应用|该应用|这个软件)(?:里|中|内)?[，,\s]*(.+)$/);
  if (sameApp) return { app: app.packageName, goal: sameApp[1].trim() };
  if (/^(?:打开|切到|切换到|进入|核对|查看).{1,28}(?:页|选项卡|标签)$/.test(text))
    return { app: app.packageName, goal: text };
  return null;
}

const blocked = (message: string): ChatPhonePreparation => ({ kind: 'blocked', message });

// Preparation may read the launcher catalog and service state. The foreground app is
// launched only after the confirmation for this turn has been accepted in chat.
export async function prepareChatPhone(options: PreparationOptions): Promise<ChatPhonePreparation> {
  const { device, signal } = options;
  if (!device) return blocked('这个任务需要在安卓手机上的 Ada 中运行。');
  if (signal?.aborted) return blocked('手机任务已停止。');
  const goal = options.goal.trim();
  if (!goal || goal.length > 180) return blocked('请用 180 个字符以内说明要在手机上完成的事。');
  try {
    const apps = await device.getApps();
    if (signal?.aborted) return blocked('手机任务已停止。');
    const scopedName = phoneGoalRequest(goal)?.app || explicitLauncherName(goal);
    const explicit = currentReference(scopedName) ? undefined : scopedName;
    const named = currentReference(options.app) ? undefined : options.app?.trim();
    const launch = launchName(goal);
    const installedLaunch = matchPhoneApps(apps, launch).length ? launch : undefined;
    const wanted = named || explicit || installedLaunch || options.previousApp?.packageName || launch;
    if (explicit && named) {
      const byText = matchPhoneApps(apps, explicit);
      const selected = matchPhoneApps(apps, named);
      const corresponds = selected.some(app => byText.some(target => app.packageName === target.packageName) ||
        (!byText.length && similarName(explicit, app.label)));
      if (selected.length && !corresponds)
        return blocked('目标里写的是「' + explicit + '」，选中的应用是「' + named + '」。请说一下要用哪个应用。');
    }
    const matches = matchPhoneApps(apps, wanted);
    if (matches.length !== 1) {
      if (!apps.length) return blocked('没有找到可以打开的本机应用。');
      const candidates = matches.length ? matches : wanted ? apps.filter(app => similarName(wanted, app.label)) : apps;
      if (!candidates.length) return blocked('本机没有找到「' + wanted + '」。请告诉我桌面上显示的应用名称，再继续这个目标。');
      const message = !wanted ? '要在哪个应用里做这件事？可以直接回复应用名称。' : matches.length ?
        '手机上有多个与「' + wanted + '」匹配的应用。请选择其中一个。' :
        '没有找到名称完全相同的「' + wanted + '」。你指的是以下应用吗？';
      return { kind: 'choose', goal, candidates: candidates.slice(0, 24), message };
    }
    const app = matches[0];
    const launchOnly = isLaunch(goal, app);
    const target = launchOnly ? null : describePhoneGoal(goal, app.label, app.packageName);
    if (target && 'error' in target) return blocked(target.error);
    const remote = target?.mode === 'interactive';
    const modelName = remote ? options.modelName?.trim() || null : null;
    if (remote && !modelName) return blocked('这个操作需要模型查看应用控件。在模型设置里连接模型后，可以回到这里继续。');
    const useAdb = !launchOnly && options.backend === 'adb';
    const status = await device.getTaskStatus();
    if (status.state === 'active' || status.state === 'waiting')
      return blocked('手机上已有任务在运行。结束当前任务后可以继续。');
    if (useAdb) {
      const changeMethod = (message: string): ChatPhonePermission => ({
        kind:'permission', backend:'adb', app, goal, modelName, message,
      });
      if (!options.adb) return changeMethod('当前安装包无法连接 Shizuku。可在操控设置中切换到无障碍。');
      if (target?.mode !== 'interactive' && target?.mode !== 'navigate')
        return changeMethod('这个目标使用无障碍读取专用页面。在操控设置中选择「无障碍」，再继续原任务。');
      if (target.mode === 'interactive' && literalEdit(goal))
        return changeMethod('在可见字段中输入原文需要无障碍。请在操控设置中选择「无障碍」，再继续这项任务。');
      const state = await options.adb.getAdbStatus();
      if (state.state !== 'ready') return changeMethod(state.message || '请在操控设置中检查 Shizuku 连接。');
      if (state.busy) return blocked('已有一项 ADB 操作正在进行。请先结束当前任务。');
    } else if (!launchOnly && !await device.isAccessibilityEnabled()) {
      return {
        kind: 'permission', goal, app, modelName,
        message: '要在「' + app.label + '」完成「' + goal + '」，请在安卓无障碍设置中开启「Ada 应用内导航」，然后回到这段对话。',
      };
    }
    if (signal?.aborted) return blocked('手机任务已停止。');
    const action = launchOnly ? 'Ada 会打开「' + app.label + '」。' : useAdb
      ? 'Ada 将通过 ADB（Shizuku）操作前台的「'+app.label+'」。返回 Ada 可停止。'
      : 'Ada 将通过无障碍操作前台的「' + app.label + '」。';
    const sharing = modelName ? '确认后，本次目标、相关控件的标识、类型、短标签、状态、可见读数和最近几步操作会发送给 ' + modelName + '。' :
      launchOnly ? '' : '控件在本机处理。';
    const localBrowse = target?.mode === 'videoSearch' || target?.mode === 'menuCompare';
    const receipt = !options.modelName ? '结果会写回这段对话。' : localBrowse ?
      '结果会写回对话，之后使用 ' + options.modelName + ' 时可能作为上下文发送。' :
      '结果会写回这段对话，并返回当前对话模型 ' + options.modelName + '。';
    return { kind: 'approval', goal, app, modelName, ...(useAdb ? {backend:'adb' as const} : {}), message: action + (launchOnly ? '' : '本次目标为「' + goal + '」。') + sharing + receipt };
  } catch {
    const message = options.backend === 'adb' ? '未能连接 ADB 服务。请检查 Shizuku 的运行状态和 Ada 的授权后重试。' : '暂时读不到手机上的应用或服务状态，请稍后重试。';
    return blocked(signal?.aborted ? '手机任务已停止。' : message);
  }
}

const consumed = new WeakSet<ChatPhoneApproval>();

type RunOptions = Transport & {
  approval: ChatPhoneApproval;
  device: ChatPhoneDevice | null;
  modelName?: string | null;
  modelPlanner?: GoalPlanner;
  resumeBrowse?: BrowseCheckpoint;
  resumeVisible?: boolean;
  onBrowseCheckpoint?: (checkpoint: BrowseCheckpoint) => void;
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
};

export async function runApprovedChatPhone(options: RunOptions): Promise<GoalResult> {
  const { approval, device, signal } = options;
  const result = (status: GoalResult['status'], message: string): GoalResult =>
    ({ status, message, steps: 0, history: [] });
  if (!approval || approval.kind !== 'approval' || consumed.has(approval) || signal?.aborted)
    return result('stopped', '这一次手机操作已结束。');
  consumed.add(approval);
  const requested = options.backend ?? 'accessibility';
  if (approval.backend === 'adb' && requested !== 'adb')
    return result('unverified','手机操控方式已改变，请重新确认。');
  const fresh = await prepareChatPhone({ backend:requested, adb:options.adb, goal: approval.goal, app: approval.app.packageName, device, modelName: options.modelName, signal });
  if (signal?.aborted) return result('stopped', '手机任务已停止。');
  if (fresh.kind !== 'approval' || !device) return result('unverified', fresh.message);
  if (fresh.backend !== approval.backend || fresh.app.packageName !== approval.app.packageName || fresh.app.label !== approval.app.label ||
      fresh.modelName !== approval.modelName || fresh.message !== approval.message || (!!fresh.modelName && !options.modelPlanner))
    return result('unverified', '应用或模型信息已改变，请重新确认本次操作。');
  if (options.resumeVisible) {
    if (fresh.backend === 'adb') return result('unverified','从上次页面继续需要使用无障碍。');
    const plan = describePhoneGoal(fresh.goal, fresh.app.label, fresh.app.packageName);
    if ('error' in plan || (plan.mode !== 'videoSearch' && plan.mode !== 'menuCompare'))
      return result('unverified', '从当前页面继续仅适用于已确认的搜索视频或菜单浏览任务。');
    if (typeof device.resumeVisibleGoalTask !== 'function')
      return result('unverified', '当前版本的安卓导航服务无法接续原页面。可以明确选择重新打开「' + fresh.app.label + '」。');
  }
  if (isLaunch(fresh.goal, fresh.app)) {
    try {
      await device.startTask(fresh.app.packageName, []);
      return result('observed', '安卓已接受打开「' + fresh.app.label + '」的请求。');
    } catch {
      return result('unverified', '安卓未能打开「' + fresh.app.label + '」。');
    }
  }
  let bridge: GoalBridge = device;
  if (fresh.backend === 'adb') {
    if (!options.adb) return result('unverified','ADB 连接已断开。');
    bridge = adbGoalBridge(options.adb);
  }
  const outcome = await runPhoneGoal({
    goal: fresh.goal, appLabel: fresh.app.label, packageName: fresh.app.packageName, bridge,
    modelPlanner: fresh.modelName ? options.modelPlanner : undefined, shareControls: !!fresh.modelName,
    signal, onProgress: options.onProgress, resumeBrowse: options.resumeBrowse, resumeVisible: options.resumeVisible,
    onBrowseCheckpoint: options.onBrowseCheckpoint,
  });
  return fresh.backend === 'adb'
    ? {...outcome, history:['本次选择 ADB（Shizuku）', ...outcome.history]} : outcome;
}
