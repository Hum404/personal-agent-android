import { isAgentAction, type AgentAction } from './engine.ts';
import type { AgentId } from './agentSkills.ts';
import { restoreBrowseCheckpoint, type BrowseCheckpoint } from './browsePhoneGoal.ts';
import type { ChatPhonePreparation } from './chatPhone.ts';
import { restoreReminderContext, type ReminderContext } from './secretaryReminders.ts';
import type { WorkReference } from './unfinishedPhoneWork.ts';

export type ChatAppRef = { label: string; packageName: string };
export type ChatDraft = { title: string; body: string; revision: number };
export type ChatWorkspace = {
  checklist: string[];
  lastPhoneApp?: ChatAppRef;
  lastPhoneGoal?: string;
  draft?: ChatDraft;
};
export type ChatTaskStep = {
  id: string;
  name: string;
  summary: string;
  status: 'running' | 'completed' | 'failed' | 'interrupted';
};
export type ChatPhoneAttempt = {
  goal: string;
  appHint?: string;
  app?: ChatAppRef;
  progress?: string;
  reason?: string;
  outcome?: 'verified' | 'observed' | 'partial' | 'failed' | 'stopped';
  checkpoint?: BrowseCheckpoint;
};
export type ChatTask = {
  phone?: ChatPhoneAttempt;
  prompt: string;
  status: 'running' | 'awaiting' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  steps: ChatTaskStep[];
  pending?: Exclude<ChatPhonePreparation, { kind: 'blocked' }>;
};

export type ActionStatus = 'pending' | 'cancelled' | 'opened' | 'started' |
  'saved' | 'saveUnconfirmed' | 'draftOpened' | 'previewed' | 'externalOpened' | 'previewedAndExternal';

export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  action?: AgentAction;
  subscriptionError?: boolean;
  actionStatus?: ActionStatus;
  agentId?: AgentId;
  agentName?: string;
  skillName?: string;
  reminder?: ReminderContext;
  workChoices?: WorkReference[];
  task?: ChatTask;
};

export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: StoredMessage[];
  workspace?: ChatWorkspace;
  agentId?: AgentId;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAgentId(value: unknown): value is AgentId {
  return value === 'ada' || value === 'planner' || value === 'writer' ||
    (typeof value === 'string' && value.startsWith('custom-agent-') && value.length > 'custom-agent-'.length);
}

function shortText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && value.trim().length > 0;
}

export function isChatDraft(value: unknown): value is ChatDraft {
  return isRecord(value) && typeof value.title === 'string' && value.title.length <= 80 &&
    typeof value.body === 'string' && value.body.length <= 16000 &&
    typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision > 0;
}

function restoreAppRef(value: unknown): ChatAppRef | undefined {
  if (!isRecord(value) || !shortText(value.label, 120) || !shortText(value.packageName, 255) ||
      !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)*$/.test(value.packageName)) return;
  return { label: value.label, packageName: value.packageName };
}

function restoreChatWorkspace(value: unknown): ChatWorkspace | undefined {
  if (!isRecord(value) || !Array.isArray(value.checklist)) return;
  const checklist = value.checklist.slice(0, 200).filter((item): item is string => shortText(item, 2000));
  const workspace: ChatWorkspace = { checklist };
  if (isChatDraft(value.draft)) {
    const { title, body, revision } = value.draft;
    workspace.draft = { title, body, revision };
  }
  const app = restoreAppRef(value.lastPhoneApp);
  if (app) {
    workspace.lastPhoneApp = app;
    if (shortText(value.lastPhoneGoal, 180)) workspace.lastPhoneGoal = value.lastPhoneGoal;
  }
  return workspace;
}

function restorePending(value: unknown): ChatTask['pending'] {
  if (!isRecord(value) || !shortText(value.goal, 180) || !shortText(value.message, 2000)) return;
  const { kind, goal, message } = value;
  if (kind === 'choose' && Array.isArray(value.candidates) && value.candidates.length <= 100) {
    const candidates: ChatAppRef[] = [];
    for (const item of value.candidates) {
      const app = restoreAppRef(item);
      if (!app) return;
      candidates.push(app);
    }
    return { kind, goal, message, candidates };
  }
  if (kind !== 'approval' && kind !== 'permission') return;
  const app = restoreAppRef(value.app);
  if (!app || !(value.modelName === null || shortText(value.modelName, 512))) return;
  return { kind, goal, message, app, modelName:value.modelName,
    ...(value.backend === 'adb' ? {backend:'adb' as const} : {}),
    ...(kind === 'approval' && value.offerResumeVisible === true ? {offerResumeVisible:true} : {}) };
}

function restoreStep(value: unknown): ChatTaskStep | undefined {
  if (!isRecord(value) || !shortText(value.id, 128) || !shortText(value.name, 200) ||
      typeof value.summary !== 'string' || value.summary.length > 8000) return;
  const status = value.status === 'running' ? 'interrupted' : value.status;
  if (status !== 'completed' && status !== 'failed' && status !== 'interrupted') return;
  return { id: value.id, name: value.name, summary: value.summary, status };
}

// A checkpoint identifies evidence to verify again in the current foreground
// app. It contains no node IDs, previous consent or executable command.
function restorePhoneAttempt(value: unknown): ChatPhoneAttempt | undefined {
  if (!isRecord(value) || !shortText(value.goal, 180)) return;
  const attempt: ChatPhoneAttempt = {goal:value.goal};
  const app = restoreAppRef(value.app);
  if (app) attempt.app = app;
  if (shortText(value.appHint,255)) attempt.appHint = value.appHint;
  if (shortText(value.progress,1200)) attempt.progress = value.progress;
  if (shortText(value.reason,4000)) attempt.reason = value.reason;
  const outcome = value.outcome;
  if (outcome === 'verified' || outcome === 'observed' || outcome === 'partial' || outcome === 'failed' || outcome === 'stopped') attempt.outcome = outcome;
  const checkpoint = app && restoreBrowseCheckpoint(value.checkpoint, app.packageName);
  if (checkpoint) attempt.checkpoint = checkpoint;
  return attempt;
}

// Only called on cold load. A saved running task has no live execution or approval token.
function restoreChatTask(value: unknown): ChatTask | undefined {
  if (!isRecord(value) || !shortText(value.prompt, 4000) || !Array.isArray(value.steps)) return;
  const status = value.status;
  if (status !== 'running' && status !== 'awaiting' && status !== 'completed' &&
      status !== 'stopped' && status !== 'interrupted' && status !== 'failed') return;
  const steps: ChatTaskStep[] = [];
  const ids = new Set<string>();
  for (const item of value.steps.slice(0, 120)) {
    const step = restoreStep(item);
    if (!step || ids.has(step.id)) continue;
    steps.push(step);
    ids.add(step.id);
  }
  const task: ChatTask = { prompt: value.prompt, status: status === 'running' ? 'interrupted' : status, steps };
  const phone = restorePhoneAttempt(value.phone);
  if (phone) task.phone = phone;
  if (status === 'awaiting' && value.pending !== undefined) {
    const pending = restorePending(value.pending);
    if (pending) task.pending = pending;
    else task.status = 'interrupted';
  }
  return task;
}

function readActionStatus(action: AgentAction, status: unknown): ActionStatus {
  if (status === 'pending' || status === 'cancelled') return status;
  // Builds through 1.4 stored every successful handoff as "done".
  switch (action.type) {
    case 'calendar':
      if (status === 'done' || status === 'draftOpened') return 'draftOpened';
      if (status === 'saved' || status === 'saveUnconfirmed') return status;
      break;
    case 'maps':
    case 'search':
      if (status === 'done' || status === 'externalOpened') return 'externalOpened';
      if (status === 'previewed' || status === 'previewedAndExternal') return status;
      break;
    case 'device':
      if (action.steps.length) return status === 'done' || status === 'started' ? 'started' : 'cancelled';
      return status === 'done' || status === 'opened' ? 'opened' : 'cancelled';
    case 'settings':
    case 'dial':
      if (status === 'done' || status === 'opened') return 'opened';
  }
  return 'cancelled';
}

function readMessage(value: unknown): StoredMessage | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    (value.role !== 'user' && value.role !== 'assistant') ||
    typeof value.text !== 'string'
  ) {
    return null;
  }
  const message: StoredMessage = { id: value.id, role: value.role, text: value.text };
  if (isAgentId(value.agentId)) message.agentId = value.agentId;
  if (typeof value.agentName === 'string') message.agentName = value.agentName;
  if (typeof value.skillName === 'string') message.skillName = value.skillName;
  if (value.role === 'assistant') {
    const reminder = restoreReminderContext(value.reminder);
    if (reminder) message.reminder = reminder;
    if (Array.isArray(value.workChoices) && value.workChoices.length <= 9 && value.workChoices.every(
      ref=>isRecord(ref) && shortText(ref.chatId,128) && shortText(ref.messageId,128))) {
      message.workChoices = value.workChoices.map(ref=>({chatId:ref.chatId,messageId:ref.messageId}));
    }
    const task = restoreChatTask(value.task);
    if (task) message.task = task;
  }
  if (value.role === 'assistant' && value.subscriptionError === true) message.subscriptionError = true;
  if (value.role === 'assistant' && isAgentAction(value.action)) {
    message.action = value.action;
    message.actionStatus = readActionStatus(value.action, value.actionStatus);
  }
  return message;
}

export function restoreConversation(value: unknown): Conversation | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.title !== 'string' ||
    typeof value.updatedAt !== 'number' ||
    !Number.isFinite(value.updatedAt) ||
    !Array.isArray(value.messages)
  ) {
    return null;
  }
  const messages = value.messages
    .map(readMessage)
    .filter((message): message is StoredMessage => message !== null);
  const workspace = restoreChatWorkspace(value.workspace);
  return { id: value.id, title: value.title, updatedAt: value.updatedAt, messages,
    ...(workspace ? { workspace } : {}),
    ...(isAgentId(value.agentId) ? { agentId: value.agentId } : {}) };
}
