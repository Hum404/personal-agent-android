import type { GoalBridge } from './phoneGoal.ts';

export type PhoneBackend = 'accessibility' | 'adb';
export type AdbStatus = {
  state: 'missing' | 'offline' | 'unauthorized' | 'ready' | 'unsupported';
  message: string;
  busy?: boolean;
};
export type AdbControl = {
  getAdbStatus(): Promise<AdbStatus>;
  requestAdbPermission(): Promise<AdbStatus>;
  startAdbGoalTask: GoalBridge['startGoalTask'];
  observeAdbGoal: GoalBridge['observeGoal'];
  applyAdbGoal: GoalBridge['applyGoal'];
  finishAdbGoal: GoalBridge['finishGoal'];
  stopAdbGoal: GoalBridge['stopGoal'];
};

export function adbGoalBridge(adb: AdbControl): GoalBridge {
  return {
    supportedGoalActions: ['tap','scroll'],
    pollDuringPlanning: false,
    startGoalTask: (pkg, mode, target) => adb.startAdbGoalTask(pkg, mode, target),
    observeGoal: id => adb.observeAdbGoal(id),
    applyGoal: (id, revision, action) => adb.applyAdbGoal(id, revision, action),
    finishGoal: (id, message) => adb.finishAdbGoal(id, message),
    stopGoal: id => adb.stopAdbGoal(id),
  };
}
