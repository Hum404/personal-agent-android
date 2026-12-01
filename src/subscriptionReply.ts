import type { SkillContext } from './agentSkills.ts';
import {
  decodeReply, planInChat,
  modelInstructions,
  recentMessages,
  type AgentMessage,
  type AgentReply,
} from './engine.ts';

export type PlanTransport = {
  reply(
    model: string,
    instructions: string,
    messages: AgentMessage[],
    requestId: string,
  ): Promise<string>;
  cancel(requestId: string): Promise<void>;
};

let sequence = 0;

// Expo includes the Java exception class in Android promise rejections.
// Only Ada's own complete messages can be shown; an IOException can also contain a response body.
const expoReplyPrefix = /^Call to function 'AdaChatGpt\.reply' has been rejected\.\r?\n→ Caused by: (?:java\.io\.IOException|java\.lang\.Illegal(?:Argument|State)Exception|expo\.modules\.adachatgpt\.(?:ChatGptApiException|OAuthFailure)): /;
const knownReplyErrors = new Set([
  '请在 Ada 安卓安装包中连接 ChatGPT 订阅。',
  '请选择 ChatGPT 模型后重试。',
  '请输入消息。',
  '对话格式无效。',
  '请先选择已登录的 ChatGPT 账户。',
  '账户正在切换，请稍后重试。',
  '当前 ChatGPT 账户已切换，请重新选择模型。',
  '请先登录 ChatGPT 并授权使用套餐额度。',
  'ChatGPT 登录已过期，请使用原账户重新登录。',
  'ChatGPT 套餐使用权限已取消，请重新授权。',
  'ChatGPT 返回的授权已过期，请重试。',
  'ChatGPT 身份验证失败，请重新登录。',
  'ChatGPT 凭据无效，请重新连接。',
  'ChatGPT 未接受当前登录凭据，请检查帐号和套餐授权。',
  '当前帐号、地区或访问权限无法使用此 ChatGPT 套餐请求。',
  'ChatGPT 使用已达限额或请求过于频繁，请稍后重试。',
  'ChatGPT 套餐服务暂时不可用，请稍后再试。',
  '已达到 ChatGPT 用量限制，请在 ChatGPT 的用量设置中查看。',
  'ChatGPT 暂时无法核实帐号或可用额度，请稍后再试。',
  '当前帐号或工作区不支持在 Ada 中使用 ChatGPT 套餐。',
  '当前套餐不支持此模型或请求功能。',
  '当前授权不支持此操作，请在模型设置中检查 ChatGPT 连接。',
  '请求已取消。',
  '等待 ChatGPT 响应超时，请重试。',
  'ChatGPT 返回的数据格式无效，请重试。',
  'ChatGPT 返回的数据过大。',
  'ChatGPT 流式数据行不完整或过大，请重试。',
  'ChatGPT 返回的文本片段格式无效。',
  'ChatGPT 返回的文本格式无效。',
  'ChatGPT 未返回流式响应。',
  'ChatGPT 的响应事件过大。',
  'ChatGPT 的回复过长。',
  'ChatGPT 没有返回数据。',
  'ChatGPT 没有返回文本。',
  'ChatGPT 无法完成这项请求。',
  'ChatGPT 未能完成本次回复，请重试。',
  'ChatGPT 的回复未完成，请重试。',
  '连接在 ChatGPT 回复完成前中断，请重试。',
]);
const safeMediaTypes = new Set([
  '类型未知', 'text/html', 'text/plain', 'text/event-stream', 'application/json',
  'application/problem+json', 'application/octet-stream', 'application/xml', 'text/xml',
]);
const unrecognizedResponse = /^ChatGPT 返回了无法识别的响应（HTTP (2\d{2})，(类型未知|[a-z0-9][a-z0-9.+-]{0,23}\/[a-z0-9][a-z0-9.+-]{0,47})）。请检查网络或代理设置后重试。$/;
const statusOnlyError = /^(?:ChatGPT 服务返回 HTTP [1-5]\d{2}，请稍后重试。|ChatGPT 授权服务返回 HTTP [1-5]\d{2}。)$/;

function subscriptionErrorMessage(error: unknown): string {
  if (error instanceof Error && typeof error.message === 'string' && error.message.length < 384) {
    const message = error.message.replace(expoReplyPrefix, '');
    if (knownReplyErrors.has(message) || statusOnlyError.test(message)) {
      return message;
    }
    const diagnosis = unrecognizedResponse.exec(message);
    if (diagnosis) {
      const [, status, mediaType] = diagnosis;
      const label = safeMediaTypes.has(mediaType) ? mediaType : '其他类型';
      return `ChatGPT 返回了无法识别的响应（HTTP ${status}，${label}）。请检查网络或代理设置后重试。`;
    }
  }
  return '未能完成 ChatGPT 请求，请检查网络和模型设置中的 ChatGPT 连接后重试。';
}

export async function planSubscriptionReply(
  messages: AgentMessage[],
  model: string,
  transport: PlanTransport,
  signal?: AbortSignal,
  context?: SkillContext,
): Promise<AgentReply> {
  if (!model.trim()) throw new Error('请选择订阅模型。');
  const latest = messages[messages.length - 1];
  if (latest?.role !== 'user' || !latest.content.trim()) throw new Error('请先输入消息。');
  if (signal?.aborted) throw new Error('请求已取消。');
  if (context?.skill?.kind === 'offline') {
    const direct = planInChat(messages, undefined, context);
    if (direct) return direct;
  }
  const raw = await requestSubscriptionText(recentMessages(messages, context), modelInstructions(context), model, transport, signal);
  return decodeReply(raw, latest.content, context);
}

export async function requestSubscriptionText(
  history: AgentMessage[], system: string, model: string, transport: PlanTransport, signal?: AbortSignal,
): Promise<string> {
  if (!model.trim()) throw new Error('请选择订阅模型。');
  if (signal?.aborted) throw new Error('请求已取消。');
  const id = Date.now().toString(36) + '-' + (++sequence).toString(36);
  const cancel = () => {
    void transport.cancel(id).catch(() => {});
  };
  signal?.addEventListener('abort', cancel);
  let raw: string;
  try {
    raw = await transport.reply(model.trim(), system, history, id);
  } catch (error) {
    throw new Error(signal?.aborted ? '请求已取消。' : subscriptionErrorMessage(error));
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  if (signal?.aborted) throw new Error('请求已取消。');
  return raw;
}
