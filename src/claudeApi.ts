import type { SkillContext } from './agentSkills.ts';
import {
  decodeReply, planInChat, modelInstructions, recentMessages, validateModelConfig, validateModelKey,
  type AgentMessage, type AgentReply, type ModelConfig,
} from './engine.ts';
import { normalizeModelIds } from './publicModelCatalog.ts';

const origin = 'https://api.anthropic.com';

export function isClaudeEndpoint(value: string): boolean {
  const raw = value.trim();
  const host = /^https:\/\/api\.anthropic\.com(?::443)?(?=\/|$)/i.exec(raw);
  return !!host && /^(?:\/?|\/v1(?:\/(?:models|messages))?\/?)$/.test(raw.slice(host[0].length));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function withDeadline<T>(
  timeoutMs: number,
  signal: AbortSignal | undefined,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  if (signal?.aborted) throw new Error('请求已取消。');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  const timer = setTimeout(abort, timeoutMs);
  try {
    const value = await work(controller.signal);
    if (controller.signal.aborted) throw new Error();
    return value;
  } catch (error) {
    if (signal?.aborted) throw new Error('请求已取消。');
    if (controller.signal.aborted) throw new Error('等待 Claude API 响应超时，请重试。');
    if (error instanceof TypeError) throw new Error('无法连接 Claude API，请检查网络。');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function responseError(status: number, data: unknown): Error {
  const detail = isObject(data) && isObject(data.error) ? data.error.message : undefined;
  if (status === 402 || (status === 400 && typeof detail === 'string' && /credit balance is too low/i.test(detail))) {
    return new Error('Claude API 可用额度不足，请在 Claude Console 查看额度。');
  }
  switch (status) {
    case 401: return new Error('Claude API 密钥无效，请检查 Claude Console 中的密钥。');
    case 403: return new Error('当前 Claude API 密钥或工作区无权访问此资源。');
    case 404: return new Error('Claude API 未找到请求的资源，请重新获取模型并选择可用模型。');
    case 413: return new Error('当前对话过长，请缩短消息或新建对话。');
    case 429: return new Error('Claude API 已达到速率或用量限制，请稍后再试。');
    case 529: return new Error('Claude API 暂时繁忙，请稍后再试。');
    default: return new Error('Claude API 返回 HTTP ' + status + '，请检查配置或稍后重试。');
  }
}

async function requestJson(
  url: string, apiKey: string, signal: AbortSignal, body?: object,
): Promise<Record<string, unknown>> {
  if (signal.aborted) throw new Error('请求已取消。');
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET',
    credentials: 'omit',
    redirect: 'error',
    signal,
    headers: {
      Accept: 'application/json',
      'anthropic-version': '2023-06-01',
      'x-api-key': apiKey.trim(),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result: unknown = await response.json().catch(() => null);
  if (!response.ok) throw responseError(response.status, result);
  if (!isObject(result)) throw new Error('Claude API 返回的数据格式无效。');
  return result;
}

export async function getClaudeModels(apiKey: string, signal?: AbortSignal): Promise<string[]> {
  if (!apiKey.trim()) throw new Error('请先填写 Claude Console API 密钥。');
  validateModelKey(apiKey);
  return withDeadline(30_000, signal, async activeSignal => {
    const listUrl = origin + '/v1/models?limit=100';
    let url = listUrl;
    const ids: string[] = [];
    const usedCursors = new Set<string>();
    for (let page = 0; page < 25; page++) {
      const result = await requestJson(url, apiKey, activeSignal);
      if (!Array.isArray(result.data) || typeof result.has_more !== 'boolean' || result.data.length > 100) {
        throw new Error('Claude API 返回的模型列表格式无效。');
      }
      ids.push(...normalizeModelIds(result.data.map(entry => isObject(entry) ? entry.id : null)));
      if (!result.has_more) return normalizeModelIds(ids);
      const cursor = result.last_id;
      if (typeof cursor !== 'string' || !cursor.trim() || cursor.length > 200 || usedCursors.has(cursor)) {
        throw new Error('Claude API 返回了无效的分页标记，请重新获取。');
      }
      usedCursors.add(cursor);
      url = listUrl + '&after_id=' + encodeURIComponent(cursor);
    }
    throw new Error('Claude API 模型列表页数过多，请手动填写模型 ID。');
  });
}

export async function planClaudeReply(
  messages: AgentMessage[], config: ModelConfig, signal?: AbortSignal, context?: SkillContext,
): Promise<AgentReply> {
  if (signal?.aborted) throw new Error('请求已取消。');
  if (context?.skill?.kind === 'offline') {
    const direct = planInChat(messages, undefined, context);
    if (direct) return direct;
  }
  const raw = await requestClaudeText(recentMessages(messages, context), modelInstructions(context), config, signal);
  return decodeReply(raw, messages[messages.length - 1].content, context);
}

export async function requestClaudeText(
  history: AgentMessage[], system: string, config: ModelConfig, signal?: AbortSignal,
): Promise<string> {
  if (!isClaudeEndpoint(config.baseUrl)) throw new Error('请使用 Claude 官方 API 服务地址。');
  validateModelConfig(config);
  const firstUser = history.findIndex(message => message.role === 'user');
  if (firstUser < 0 || history[history.length - 1].role !== 'user') throw new Error('请先输入一条消息。');
  return withDeadline(60_000, signal, async activeSignal => {
    const result = await requestJson(origin + '/v1/messages', config.apiKey, activeSignal, {
      model: config.model.trim(),
      max_tokens: 2048,
      system,
      messages: history.slice(firstUser),
    });
    if (result.type !== 'message' || result.role !== 'assistant') throw new Error('Claude API 返回了无效的消息。');
    if (result.stop_reason === 'refusal') return 'Claude 无法完成这项请求。';
    if (result.stop_reason === 'max_tokens' || result.stop_reason === 'model_context_window_exceeded') {
      throw new Error('Claude 的回复超出长度限制，请缩短请求后重试。');
    }
    if (result.stop_reason !== 'end_turn' || !Array.isArray(result.content)) {
      throw new Error('Claude 未完成本次回复，请重试。');
    }
    const text = result.content.flatMap(part =>
      isObject(part) && part.type === 'text' && typeof part.text === 'string' ? [part.text] : [],
    ).join('');
    return text;
  });
}
