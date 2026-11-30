import { validateModelConfig, type ModelConfig } from './engine.ts';

export type SubscriptionSelection = { model: string; accountId: string };
export type ModelPreferences = { api: ModelConfig | null; subscription: SubscriptionSelection | null; apiPaused?: boolean };
export const localPreferences: ModelPreferences = { api: null, subscription: null };

function readApi(value: unknown): ModelConfig | null {
  if (value == null) return null;
  if (
    typeof value !== 'object' ||
    !('baseUrl' in value) ||
    typeof value.baseUrl !== 'string' ||
    !('model' in value) ||
    typeof value.model !== 'string' ||
    !('apiKey' in value) ||
    typeof value.apiKey !== 'string'
  ) {
    throw new Error('模型配置损坏，请重新设置。');
  }
  const api = { baseUrl: value.baseUrl, model: value.model, apiKey: value.apiKey };
  validateModelConfig(api);
  return api;
}

export function readModelPreferences(value: unknown): ModelPreferences {
  if (value == null) return localPreferences;
  // Versions 1.0–1.2 stored the API profile directly under the same secure key.
  if (typeof value !== 'object' || !('version' in value))
    return { api: readApi(value), subscription: null };
  if (value.version !== 2 || !('api' in value) || !('subscription' in value))
    throw new Error('无法读取模型配置。');
  const api = readApi(value.api);
  const selected = value.subscription;
  if (selected === null) {
    return api && 'apiPaused' in value && value.apiPaused === true
      ? { api, subscription: null, apiPaused: true }
      : { api, subscription: null };
  }
  if (
    !selected ||
    typeof selected !== 'object' ||
    !('model' in selected) ||
    typeof selected.model !== 'string' ||
    !selected.model.trim() ||
    !('accountId' in selected) ||
    typeof selected.accountId !== 'string' ||
    !selected.accountId.trim()
  ) {
    throw new Error('订阅配置损坏，请重新选择账号和模型。');
  }
  return { api, subscription: { model: selected.model, accountId: selected.accountId } };
}
