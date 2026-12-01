import { startActivityAsync } from 'expo-intent-launcher';
import { Platform } from 'react-native';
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
      return { title: '网页搜索', detail: action.query };
    case 'calendar':
      return { title: '安排日程', detail: action.title + '\n' + localDateTime(action.start) + ' 至 ' + localDateTime(action.end) };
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

export async function executeAction(action: Extract<AgentAction, { type: 'settings' | 'dial' }>): Promise<ActionResult> {
  if (!isAgentAction(action)) {
    return { status: 'failed', message: '操作内容不完整，请重新描述要执行的任务。' };
  }
  if (Platform.OS !== 'android') {
    return { status: 'unavailable', message: '请在安卓设备上打开此操作。' };
  }
  try {
    if (action.type === 'settings') {
      const screen = settingsScreens[action.screen ?? 'general'];
      await startActivityAsync(screen.intent);
      return { status: 'opened', message: '已打开' + screen.title + '。' };
    }
    await startActivityAsync('android.intent.action.DIAL', {
      data: 'tel:' + action.number.replace(/[\s()-]/g, ''),
    });
    return { status: 'opened', message: '已将号码填入拨号盘。' };
  } catch {
    return { status: 'failed', message: '打开失败。请确认设备上有可处理此操作的应用，然后重试。' };
  }
}
