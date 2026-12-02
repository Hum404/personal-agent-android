import type { AdbControl } from './phoneBackend';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { DeviceAction, DeviceStep } from './engine';
import type { GoalBridge } from './phoneGoal';

export type { DeviceAction } from './engine';
export type { GoalBridge } from './phoneGoal';
export type DeviceApp = { label: string; packageName: string };
export type DeviceTaskStatus = {
  state: 'idle' | 'waiting' | 'active' | 'completed' | 'stopped';
  packageName: string | null;
  appName: string | null;
  stepIndex: number;
  stepCount: number;
  message: string;
};

type DeviceModule = GoalBridge & {
  getApps(): Promise<DeviceApp[]>;
  isAccessibilityEnabled(): Promise<boolean>;
  openAccessibilitySettings(): Promise<void>;
  startTask(packageName: string, steps: DeviceAction['steps']): Promise<void>;
  getTaskStatus(): Promise<DeviceTaskStatus>;
  stopTask(): Promise<void>;
};

// Enumeration and permission checks are local. The goal runner controls per-run model sharing.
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

export const adbControl = Platform.OS === 'android'
  ? requireOptionalNativeModule<AdbControl>('AdaAdb')
  : null;
