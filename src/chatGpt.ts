import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { AgentMessage } from './engine';

interface ChatGptModule {
  getConnected(): Promise<boolean>;
  getAccounts(): Promise<{ id: string; label: string }[]>;
  getActiveAccountId(): Promise<string | null>;
  signIn(accountId: string | null): Promise<boolean>;
  signOut(): Promise<void>;
  cancelLogin(): Promise<void>;
  listModels(): Promise<string[]>;
  reply(
    model: string,
    instructions: string,
    history: AgentMessage[],
    requestId: string,
    accountId: string,
  ): Promise<string>;
  cancel(requestId: string): Promise<void>;
}

const native =
  Platform.OS === 'android' ? requireOptionalNativeModule<ChatGptModule>('AdaChatGpt') : null;
export const supportsChatGpt = !!native;

function runtime(): ChatGptModule {
  if (!native) throw new Error('请在 Ada 安卓安装包中连接 ChatGPT 订阅。');
  return native;
}

export const chatGpt = {
  getConnected: () => runtime().getConnected(),
  getAccounts: () => runtime().getAccounts(),
  getActiveAccountId: () => runtime().getActiveAccountId(),
  signIn: (accountId?: string | null) => runtime().signIn(accountId ?? null),
  cancelLogin: () => runtime().cancelLogin(),
  signOut: () => runtime().signOut(),
  listModels: () => runtime().listModels(),
  forAccount: (accountId: string) => ({
    reply: (model: string, instructions: string, history: AgentMessage[], requestId: string) =>
      runtime().reply(model, instructions, history, requestId, accountId),
    cancel: (requestId: string) => runtime().cancel(requestId),
  }),
};
