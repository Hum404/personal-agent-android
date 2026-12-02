import type { AdbControl, PhoneBackend } from './phoneBackend.ts';
import { prepareChatPhone, runApprovedChatPhone, type ChatPhoneDevice, type ChatPhonePreparation } from './chatPhone.ts';
import { parseBrowseGoal, type BrowseCheckpoint } from './browsePhoneGoal.ts';
import type { GoalPlanner, GoalResult } from './phoneGoal.ts';
import type { DeviceApp } from './deviceControl';

export type PendingPhoneTurn = Exclude<ChatPhonePreparation, { kind: 'blocked' }>;
export type PhoneDecision = { kind: 'approve' | 'approveVisible' | 'refresh' | 'decline' } | { kind: 'choose'; app: string };
type Input = {
  backend?: () => PhoneBackend;
  adb?: AdbControl | null;
  goal: string;
  app?: string;
  previousApp?: DeviceApp;
  device: ChatPhoneDevice | null;
  modelName: string | null;
  modelPlanner?: GoalPlanner;
  signal: AbortSignal;
  ask: (pending: PendingPhoneTurn) => Promise<PhoneDecision>;
  onStart: (scope: DeviceApp) => Promise<void>;
  onProgress: (message: string) => void;
  restoredApproval?: PendingPhoneTurn;
  restoredVisible?: boolean;
  previousAttemptApp?: DeviceApp;
  resumeBrowse?: BrowseCheckpoint;
  onBrowseCheckpoint?: (checkpoint: BrowseCheckpoint) => void;
};

// Await chat input without holding an Android session, and recheck the device
// after a permission grant or returning to a previously saved approval.
export async function phoneTurn(input: Input): Promise<GoalResult> {
  let app = input.app;
  let restored = input.restoredApproval;
  const end = (message: string, status: GoalResult['status'] = 'unverified'): GoalResult =>
    ({ status, steps: 0, message, history: [] });
  while (!input.signal.aborted) {
    const backend = input.backend?.() ?? 'accessibility';
    const current = await prepareChatPhone({ backend, adb:input.adb, goal: input.goal, app, previousApp: input.previousApp,
      device: input.device, modelName: input.modelName, signal: input.signal });
    if (input.signal.aborted) break;
    if (current.kind === 'blocked') return end(current.message);
    const offerResumeVisible = backend === 'accessibility' && current.kind === 'approval' && input.device?.resumeVisibleGoalTask &&
      current.app.packageName === input.previousAttemptApp?.packageName &&
      !!parseBrowseGoal(current.goal,current.app.label,current.app.packageName);
    const ready = offerResumeVisible ? {...current,offerResumeVisible:true as const} : current;
    const sameApproval = restored?.kind === 'approval' && ready.kind === 'approval' &&
      restored.goal === ready.goal && restored.app.packageName === ready.app.packageName &&
      restored.backend === ready.backend && restored.modelName === ready.modelName && restored.message === ready.message &&
      (!input.restoredVisible || (offerResumeVisible && restored.offerResumeVisible));
    restored = undefined;
    const decision: PhoneDecision = sameApproval
      ? {kind:input.restoredVisible ? 'approveVisible' : 'approve'} : await input.ask(ready);
    if (input.signal.aborted || decision.kind === 'decline') break;
    if (decision.kind === 'choose') { app = decision.app; continue; }
    if (backend !== (input.backend?.() ?? 'accessibility')) continue;
    const visible = decision.kind === 'approveVisible';
    if (ready.kind !== 'approval' || (visible ? !offerResumeVisible : decision.kind !== 'approve')) continue;
    await input.onStart(ready.app);
    if (input.signal.aborted) break;
    return runApprovedChatPhone({ backend, adb:input.adb, approval: ready, device: input.device, modelPlanner: input.modelPlanner,
      modelName: input.modelName, resumeBrowse: input.resumeBrowse, signal: input.signal, onProgress: input.onProgress,
      onBrowseCheckpoint: input.onBrowseCheckpoint, resumeVisible: visible });
  }
  return end('本次手机操作已停止。', 'stopped');
}
