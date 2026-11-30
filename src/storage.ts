import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { isAgentAction, validateModelConfig } from './engine';
import type { AgentAction, ModelConfig } from './engine';

export type StoredMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  action?: AgentAction;
  actionStatus?: 'pending' | 'done' | 'cancelled';
};

export type Conversation = {
  id: string;
  title: string;
  updatedAt: number;
  messages: StoredMessage[];
};

const conversationKey = 'personal-agent.conversations.v1';
const modelKey = 'personal-agent.model.v1';
let webModel: ModelConfig | null = null;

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
  if (value.role === 'assistant' && isAgentAction(value.action)) {
    message.action = value.action;
    const status = value.actionStatus;
    if (status === 'pending' || status === 'done' || status === 'cancelled') {
      message.actionStatus = status;
    } else {
      message.actionStatus = 'cancelled';
    }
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

export function loadModelConfig(): Promise<ModelConfig | null> {
  return queueModel(async () => {
    if (Platform.OS === 'web') return webModel && { ...webModel };
    const snapshot = await SecureStore.getItemAsync(modelKey);
    if (snapshot === null) return null;
    try {
      const value: unknown = JSON.parse(snapshot);
      if (
        !isRecord(value) ||
        typeof value.baseUrl !== 'string' ||
        typeof value.model !== 'string' ||
        typeof value.apiKey !== 'string'
      ) {
        return null;
      }
      const profile = { baseUrl: value.baseUrl, model: value.model, apiKey: value.apiKey };
      validateModelConfig(profile);
      return profile;
    } catch {
      return null;
    }
  });
}

export async function saveModelConfig(config: ModelConfig | null): Promise<void> {
  if (config !== null) validateModelConfig(config);
  const profile = config && { baseUrl: config.baseUrl, model: config.model, apiKey: config.apiKey };
  return queueModel(async () => {
    if (Platform.OS === 'web') {
      webModel = profile;
    } else if (profile === null) {
      await SecureStore.deleteItemAsync(modelKey);
    } else {
      // Commit the endpoint and its credential together so a failed edit cannot mix profiles.
      await SecureStore.setItemAsync(modelKey, JSON.stringify(profile));
    }
  });
}
