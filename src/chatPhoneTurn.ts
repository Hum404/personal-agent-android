import { prepareChatPhone, runApprovedChatPhone, type ChatPhoneDevice, type ChatPhonePreparation } from './chatPhone.ts';
import type { GoalPlanner, GoalResult } from './phoneGoal.ts';
import type { DeviceApp } from './deviceControl';

export type PendingPhoneTurn = Exclude<ChatPhonePreparation, { kind: 'blocked' }>;
export type PhoneDecision = { kind: 'approve' | 'refresh' | 'decline' } | { kind: 'choose'; app: string };
type Input = {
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
};

// Await chat input without holding an Android session, and recheck the device
// after a permission grant or returning to a previously saved approval.
export async function phoneTurn(input: Input): Promise<GoalResult> {
  let app = input.app;
  let restored = input.restoredApproval;
  const end = (message: string, status: GoalResult['status'] = 'unverified'): GoalResult =>
    ({ status, steps: 0, message, history: [] });
  while (!input.signal.aborted) {
    const ready = await prepareChatPhone({ goal: input.goal, app, previousApp: input.previousApp,
      device: input.device, modelName: input.modelName, signal: input.signal });
    if (input.signal.aborted) break;
    if (ready.kind === 'blocked') return end(ready.message);
    const sameApproval = restored?.kind === 'approval' && ready.kind === 'approval' &&
      restored.goal === ready.goal && restored.app.packageName === ready.app.packageName &&
      restored.modelName === ready.modelName && restored.message === ready.message;
    restored = undefined;
    const decision = sameApproval ? {kind:'approve' as const} : await input.ask(ready);
    if (input.signal.aborted || decision.kind === 'decline') break;
    if (decision.kind === 'choose') { app = decision.app; continue; }
    if (decision.kind !== 'approve' || ready.kind !== 'approval') continue;
    await input.onStart(ready.app);
    if (input.signal.aborted) break;
    return runApprovedChatPhone({ approval: ready, device: input.device, modelPlanner: input.modelPlanner,
      modelName: input.modelName, signal: input.signal, onProgress: input.onProgress });
  }
  return end('本次手机操作已停止。', 'stopped');
}
