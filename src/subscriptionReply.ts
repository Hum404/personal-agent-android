import {
  decodeReply,
  modelInstructions,
  recentMessages,
  type AgentMessage,
  type AgentReply,
} from './engine.ts';

type PlanTransport = {
  reply(
    model: string,
    instructions: string,
    messages: AgentMessage[],
    requestId: string,
  ): Promise<string>;
  cancel(requestId: string): Promise<void>;
};

let sequence = 0;
export async function planSubscriptionReply(
  messages: AgentMessage[],
  model: string,
  transport: PlanTransport,
  signal?: AbortSignal,
): Promise<AgentReply> {
  if (!model.trim()) throw new Error('请选择订阅模型。');
  const latest = messages[messages.length - 1];
  if (latest?.role !== 'user' || !latest.content.trim()) throw new Error('请先输入消息。');
  if (signal?.aborted) throw new Error('请求已取消。');
  const id = Date.now().toString(36) + '-' + (++sequence).toString(36);
  const cancel = () => {
    void transport.cancel(id).catch(() => {});
  };
  signal?.addEventListener('abort', cancel);
  try {
    const raw = await transport.reply(model.trim(), modelInstructions(), recentMessages(messages), id);
    if (signal?.aborted) throw new Error('请求已取消。');
    return decodeReply(raw);
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
}
