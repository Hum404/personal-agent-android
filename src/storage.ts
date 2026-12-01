import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { isAgentAction } from './engine';
import { localPreferences, readModelPreferences, type ModelPreferences } from './modelPreferences';
import type { AgentAction } from './engine';

export type ActionStatus = 'pending' | 'cancelled' | 'opened' | 'started' |
  'saved' | 'saveUnconfirmed' | 'draftOpened' | 'previewed' | 'externalOpened' | 'previewedAndExternal';

export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  action?: AgentAction;
  subscriptionError?: boolean;
  actionStatus?: ActionStatus;
};

export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: StoredMessage[];
};

const conversationKey = 'personal-agent.conversations.v1';
const modelKey = 'personal-agent.model.v1';
let webModel = localPreferences;

// A failed operation must not prevent later reads or saves for the same key.
function storageQueue() {
  let previous: Promise<void> = Promise.resolve();
  return function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = previous.then(operation);
    previous = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
}

const queueConversation = storageQueue();
const queueModel = storageQueue();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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
  if (value.role === 'assistant' && value.subscriptionError === true) message.subscriptionError = true;
  if (value.role === 'assistant' && isAgentAction(value.action)) {
    message.action = value.action;
    message.actionStatus = readActionStatus(value.action, value.actionStatus);
  }
  return message;
}

function readConversation(value: unknown): Conversation | null {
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
  return { id: value.id, title: value.title, updatedAt: value.updatedAt, messages };
}

export function loadConversations(): Promise<Conversation[]> {
  return queueConversation(async () => {
    const snapshot = await AsyncStorage.getItem(conversationKey);
    if (snapshot === null) return [];
    let value: unknown;
    try {
      value = JSON.parse(snapshot);
    } catch {
      throw new Error('本机对话记录格式有误，无法读取。');
    }
    if (!Array.isArray(value)) throw new Error('本机对话记录格式有误，无法读取。');
    return value.map(readConversation).filter((chat): chat is Conversation => chat !== null);
  });
}

export function saveConversations(conversations: Conversation[]): Promise<void> {
  const snapshot = JSON.stringify(conversations);
  return queueConversation(() => AsyncStorage.setItem(conversationKey, snapshot));
}

export function loadModelPreferences(): Promise<ModelPreferences> {
  return queueModel(async () => {
    if (Platform.OS === 'web') return webModel;
    const snapshot = await SecureStore.getItemAsync(modelKey);
    return readModelPreferences(snapshot === null ? null : JSON.parse(snapshot));
  });
}

export function saveModelPreferences(next: ModelPreferences): Promise<void> {
  // Commit the selected route and saved API profile together, independently of native OAuth credentials.
  const checked = readModelPreferences({ version: 2, ...next });
  return queueModel(async () => {
    if (Platform.OS === 'web') webModel = checked;
    else if (!checked.api && !checked.subscription) await SecureStore.deleteItemAsync(modelKey);
    else await SecureStore.setItemAsync(modelKey, JSON.stringify({ version: 2, ...checked }));
  });
}
