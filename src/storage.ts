import type { PhoneBackend } from './phoneBackend';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { isChatDraft, restoreConversation, type Conversation } from './chatTaskTypes';
import { isCustomAgent, isCustomSkill, type CustomAgent, type CustomSkill } from './agentSkills';
import { localPreferences, readModelPreferences, type ModelPreferences } from './modelPreferences';
import { validPersonalMemory, type PersonalMemoryStore, type PersonalPreference } from './personalMemory';

export type { ActionStatus, StoredMessage, Conversation } from './chatTaskTypes';

export type AgentLibrary = { agents: CustomAgent[]; skills: CustomSkill[] };
const libraryKey = 'ada.agent-library.v1';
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
const queueLibrary = storageQueue();
const queueMemory = storageQueue();
const personalMemoryKey = 'ada.personal-preferences.v1';

async function readPersonalMemory(): Promise<PersonalPreference[]> {
  const serialized = await AsyncStorage.getItem(personalMemoryKey);
  if (serialized === null) return [];
  let value: unknown;
  try { value = JSON.parse(serialized); } catch { throw new Error('本机长期偏好暂时无法读取。'); }
  if (!validPersonalMemory(value)) throw new Error('本机长期偏好暂时无法读取。');
  return value;
}

export const personalMemoryStore: PersonalMemoryStore = {
  read: () => queueMemory(readPersonalMemory),
  update: change => queueMemory(async () => {
    const current = await readPersonalMemory();
    const next = change(current);
    if (next === current) return;
    if (!validPersonalMemory(next)) throw new Error('偏好内容无效，未能保存。');
    if (next.length) await AsyncStorage.setItem(personalMemoryKey,JSON.stringify(next));
    else await AsyncStorage.removeItem(personalMemoryKey);
  }),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readLibrary(): Promise<AgentLibrary> {
  const snapshot = await AsyncStorage.getItem(libraryKey);
  if (snapshot === null) return { agents: [], skills: [] };
  const raw: unknown = JSON.parse(snapshot);
  if (!isRecord(raw) || !Array.isArray(raw.agents) || !raw.agents.every(isCustomAgent) ||
      !Array.isArray(raw.skills) || !raw.skills.every(isCustomSkill)) {
    throw new Error('无法读取本机保存的 Agent 和技能。');
  }
  return { agents: raw.agents, skills: raw.skills };
}

export const loadAgentLibrary = () => queueLibrary(readLibrary);

// Serialize read-modify-write so an editor retry cannot overwrite a different saved item.
export function updateAgentLibrary(change: (library: AgentLibrary) => AgentLibrary): Promise<AgentLibrary> {
  return queueLibrary(async () => {
    const next = change(await readLibrary());
    if (!next.agents.every(isCustomAgent) || !next.skills.every(isCustomSkill)) {
      throw new Error('请核对名称和指令后重新保存。');
    }
    await AsyncStorage.setItem(libraryKey, JSON.stringify(next));
    return next;
  });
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
    return value.map(restoreConversation).filter((chat): chat is Conversation => chat !== null);
  });
}

export function saveConversations(conversations: Conversation[]): Promise<void> {
  if (conversations.some(c => c.workspace?.draft !== undefined && !isChatDraft(c.workspace.draft))) {
    return Promise.reject(new Error('文稿超出保存范围或修订号无效。'));
  }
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

const phoneBackendKey = 'ada.phone-backend.v1';
export async function loadPhoneBackend(): Promise<PhoneBackend> {
  return await AsyncStorage.getItem(phoneBackendKey) === 'adb' ? 'adb' : 'accessibility';
}
export function savePhoneBackend(backend: PhoneBackend) {
  return AsyncStorage.setItem(phoneBackendKey, backend);
}
