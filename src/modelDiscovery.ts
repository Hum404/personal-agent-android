import { getClaudeModels, isClaudeEndpoint } from './claudeApi.ts';
import { modelServiceRoot, validateModelKey, type ModelConfig } from './engine.ts';
import {
  getCatalogProviderId,
  modelIdsFromPublicCatalog,
  normalizeModelIds,
} from './publicModelCatalog.ts';

export const modelPresets = [
  { name: 'Claude API', baseUrl: 'https://api.anthropic.com/v1' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com' },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
] as const;

export type ModelListResult = {
  models: string[];
  source: 'provider' | 'catalog';
  notice?: string;
};

const catalogUrl = 'https://models.dev/catalog.json';
// Only public IDs are cached. The configured provider is contacted on every refresh.
const publicLists = new Map<string, { models: string[]; expires: number }>();

async function getJson(url: string, key: string, signal?: AbortSignal): Promise<unknown> {
  if (signal?.aborted) throw new Error('已取消获取模型。');
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel);
  const timeout = setTimeout(cancel, 30_000);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (key) headers.Authorization = 'Bearer ' + key;
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error('服务商拒绝了请求，请检查 API 密钥和访问权限。');
    }
    if (response.status === 429) throw new Error('服务商请求过于频繁，请稍后重试。');
    if (!response.ok) throw new Error('模型列表接口返回 HTTP ' + response.status + '。');
    return await response.json();
  } catch (error) {
    if (signal?.aborted) throw new Error('已取消获取模型。');
    if (controller.signal.aborted) throw new Error('获取模型列表超时。');
    if (error instanceof SyntaxError) throw new Error('模型列表接口返回了无效的 JSON。');
    if (error instanceof TypeError) throw new Error('无法连接模型列表接口，请检查网络和服务地址。');
    throw error;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', cancel);
  }
}

export async function fetchProviderModels(
  connection: Pick<ModelConfig, 'baseUrl' | 'apiKey'>,
  signal?: AbortSignal,
): Promise<ModelListResult> {
  const root = modelServiceRoot(connection.baseUrl);
  const key = connection.apiKey.trim();
  if (key) validateModelKey(key);
  let providerError: string;
  try {
    if (isClaudeEndpoint(connection.baseUrl)) {
      const models = await getClaudeModels(key, signal);
      if (models.length === 0) throw new Error('Claude API 没有返回模型 ID。');
      return { models, source: 'provider' };
    }
    const payload = await getJson(root + '/models', key, signal);
    const data = payload && typeof payload === 'object' && 'data' in payload ? payload.data : null;
    if (!Array.isArray(data)) throw new Error('服务商返回的列表缺少 data 数组。');
    const models = normalizeModelIds(data.map((item) => item?.id));
    if (models.length === 0) throw new Error('服务商没有返回模型 ID。');
    return { models, source: 'provider' };
  } catch (error) {
    if (signal?.aborted) throw new Error('已取消获取模型。');
    providerError = error instanceof Error ? error.message : '未能获取服务商模型列表。';
  }
  const provider = isClaudeEndpoint(connection.baseUrl) ? 'anthropic' : getCatalogProviderId(root);
  if (provider) {
    const cached = publicLists.get(provider);
    let models: string[] = [];
    if (cached && cached.expires > Date.now()) {
      models = cached.models;
    } else {
      try {
        const catalog = await getJson(catalogUrl, '', signal);
        models = modelIdsFromPublicCatalog(catalog, provider);
        if (models.length) publicLists.set(provider, { models, expires: Date.now() + 15 * 60_000 });
      } catch {
        if (signal?.aborted) throw new Error('已取消获取模型。');
      }
    }
    if (models.length) {
      return {
        models: [...models],
        source: 'catalog',
        notice: providerError + ' 以下候选来自 models.dev，当前账号的调用权限尚未验证。',
      };
    }
  }
  throw new Error(providerError + ' 你也可以手动填写模型 ID。');
}
