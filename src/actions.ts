import { createEventInCalendarAsync } from 'expo-calendar';
import { startActivityAsync } from 'expo-intent-launcher';
import { Linking, Platform } from 'react-native';
import { isAgentAction, type AgentAction } from './engine';
import { describeDeviceStep } from './deviceControl';

const settingsScreens = {
  general: { title: '系统设置', intent: 'android.settings.SETTINGS' },
  wifi: { title: 'Wi-Fi 设置', intent: 'android.settings.WIFI_SETTINGS' },
  bluetooth: { title: '蓝牙设置', intent: 'android.settings.BLUETOOTH_SETTINGS' },
  display: { title: '显示设置', intent: 'android.settings.DISPLAY_SETTINGS' },
} as const;

export type ActionResult = {
  status: 'opened' | 'unavailable' | 'failed';
  message: string;
};

function localDateTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', {
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

export function describeAction(action: AgentAction): { title: string; detail: string } {
  switch (action.type) {
    case 'settings':
      return {
        title: settingsScreens[action.screen ?? 'general'].title,
        detail: action.screen === 'wifi' ? '在系统设置中选择要连接的无线网络。' : '由你在设置页面中调整选项。',
      };
    case 'maps':
      return { title: '查找地点', detail: action.query };
    case 'search':
      return { title: '使用必应搜索', detail: action.query };
    case 'calendar':
      return { title: '新建日历草稿', detail: action.title + '\n' + localDateTime(action.start) + ' 至 ' + localDateTime(action.end) };
    case 'dial':
      return { title: '打开拨号盘', detail: action.number };
    case 'device':
      return {
        title: '打开「' + action.app + '」',
        detail: action.steps.length
          ? action.steps.map((step, index) => (index + 1) + '. ' + describeDeviceStep(step)).join('\n')
          : '选择并确认设备上的应用后打开。',
      };
  }
}

function openBrowserTab(url: string): ActionResult {
  // Create the tab on the confirmation tap so popup blocking is observable.
  const tab = window.open('about:blank', '_blank');
  if (!tab) {
    return { status: 'failed', message: '浏览器拦截了新标签页。请允许弹出窗口后重试。' };
  }
  tab.opener = null;
  tab.location.replace(url);
  return { status: 'opened', message: '已在新标签页打开查询。' };
}

export async function executeAction(action: AgentAction): Promise<ActionResult> {
  if (!isAgentAction(action)) {
    return { status: 'failed', message: '操作内容不完整，请重新描述要执行的任务。' };
  }

  try {
    if (action.type === 'device') {
      return { status: 'unavailable', message: '请先在手机操控中选择并确认应用。' };
    }
    if (action.type === 'search') {
      const url = 'https://www.bing.com/search?q=' + encodeURIComponent(action.query);
      if (Platform.OS === 'web') return openBrowserTab(url);
      await Linking.openURL(url);
      return { status: 'opened', message: '已打开必应搜索。' };
    }

    if (Platform.OS === 'web' && action.type === 'maps') {
      return openBrowserTab('https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(action.query));
    }
    if (Platform.OS !== 'android') {
      return { status: 'unavailable', message: '请在安卓设备上打开此操作。' };
    }

    switch (action.type) {
      case 'settings': {
        const screen = settingsScreens[action.screen ?? 'general'];
        await startActivityAsync(screen.intent);
        return { status: 'opened', message: '已打开' + screen.title + '。' };
      }
      case 'maps':
        await startActivityAsync('android.intent.action.VIEW', {
          data: 'geo:0,0?q=' + encodeURIComponent(action.query),
        });
        return { status: 'opened', message: '已在地图中打开地点查询。' };
      case 'calendar':
        await createEventInCalendarAsync({
          title: action.title,
          startDate: new Date(action.start),
          endDate: new Date(action.end),
        });
        return { status: 'opened', message: '已打开日历草稿，保存状态请在日历中查看。' };
      case 'dial':
        await startActivityAsync('android.intent.action.DIAL', {
          data: 'tel:' + action.number.replace(/[\s()-]/g, ''),
        });
        return { status: 'opened', message: '已将号码填入拨号盘。' };
    }
  } catch {
    return { status: 'failed', message: '打开失败。请确认设备上有可处理此操作的应用，然后重试。' };
  }
}
