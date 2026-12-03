import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { ReminderBridge } from './secretaryReminders';

export const reminderBridge = Platform.OS === 'android'
  ? requireOptionalNativeModule<ReminderBridge>('AdaReminders')
  : null;
