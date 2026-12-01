import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { DeviceAction, DeviceStep } from './engine';

export type { DeviceAction } from './engine';
export type DeviceApp = { label: string; packageName: string };
export type DeviceTaskStatus = {
  state: 'idle' | 'waiting' | 'active' | 'completed' | 'stopped';
  packageName: string | null;
  appName: string | null;
  stepIndex: number;
  stepCount: number;
  message: string;
};

type DeviceModule = {
  getApps(): Promise<DeviceApp[]>;
  isAccessibilityEnabled(): Promise<boolean>;
  openAccessibilitySettings(): Promise<void>;
  startTask(packageName: string, steps: DeviceAction['steps']): Promise<void>;
  getTaskStatus(): Promise<DeviceTaskStatus>;
  stopTask(): Promise<void>;
};

// The installed-app list and accessibility status stay on the device.
export const deviceControl = Platform.OS === 'android'
  ? requireOptionalNativeModule<DeviceModule>('AdaDevice')
  : null;

export function describeDeviceStep(step: DeviceStep): string {
  switch (step.op) {
    case 'tap': return '点击「' + step.label + '」';
    case 'searchText': return '填写搜索框「' + step.text + '」（不提交）';
    case 'scroll': return step.direction === 'down' ? '向下滚动' : '向上滚动';
    case 'back': return '返回上一页';
  }
}
