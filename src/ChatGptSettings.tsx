import React, { useEffect, useRef, useState } from 'react';
import { AppState, FlatList, Image, Linking, StyleSheet, View } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { Button, Dialog, List, Portal, Text } from 'react-native-paper';

import { chatGpt } from './chatGpt';
import { colors, materialIcon } from './theme';

export type ChatGptSubscription = {
  supported: boolean;
  activeModel: string | null;
  activeAccountId?: string | null;
  onUse: (model: string | null) => Promise<void>;
};

type Account = { id: string; label: string };
type Task = 'check' | 'login' | 'cancel' | 'models' | 'activate' | 'logout' | null;
type DialogName = 'accounts' | 'models' | 'welcome' | null;
const usageUrl = 'https://chatgpt.com/settings/usage';
const welcomeKey = 'ada.chatgpt.welcome.v1';

async function seenWelcome(): Promise<string[]> {
  const raw = await SecureStore.getItemAsync(welcomeKey);
  if (!raw) return [];
  const value: unknown = JSON.parse(raw);
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
}

export default function ChatGptSettings({
  subscription,
  disabled,
  onBusyChange,
  fallbackLabel,
}: {
  subscription: ChatGptSubscription;
  disabled: boolean;
  fallbackLabel: string;
  onBusyChange: (busy: boolean) => void;
}) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [connected, setConnected] = useState<boolean | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [task, setTask] = useState<Task>(null);
  const [dialog, setDialog] = useState<DialogName>(null);
  const [message, setMessage] = useState('');
  const operation = useRef<{ version: number; task: Task }>({ version: 0, task: null });
  const lastAccount = useRef<string | null>(null);
  const welcomeFor = useRef<string | null>(null);
  const latest = useRef({ subscription, onBusyChange, disabled });
  latest.current = { subscription, onBusyChange, disabled };

  function current(version: number) {
    return operation.current.version === version;
  }

  async function run(kind: Exclude<Task, null>, work: (version: number) => Promise<void>) {
    const prior = operation.current;
    if (prior.task && !(kind === 'cancel' && prior.task === 'login')) return;
    const version = prior.version + 1;
    operation.current = { task: kind, version };
    setTask(kind);
    setMessage('');
    if (kind !== 'check' && kind !== 'models') latest.current.onBusyChange(true);
    try {
      await work(version);
    } catch (error) {
      if (current(version))
        setMessage(error instanceof Error ? error.message : '操作未完成，请重试。');
    } finally {
      if (current(version)) {
        operation.current.task = null;
        setTask(null);
        latest.current.onBusyChange(false);
      }
    }
  }

  async function refreshSession(version: number) {
    const [authorized, id, saved] = await Promise.all([
      chatGpt.getConnected(),
      chatGpt.getActiveAccountId(),
      chatGpt.getAccounts(),
    ]).catch((error) => {
      if (current(version)) {
        setConnected(null);
        setModels([]);
        setSelected(null);
      }
      throw error;
    });
    if (current(version)) {
      if (!authorized || id !== lastAccount.current) {
        setModels([]);
        setSelected(null);
      }
      lastAccount.current = id;
      setAccountId(id);
      setAccounts(saved);
      setConnected(authorized);
    }
    return { authorized, id };
  }

  function check() {
    void run('check', async (version) => {
      await refreshSession(version);
    });
  }

  useEffect(() => {
    check();
    const subscriptionListener = AppState.addEventListener('change', (state) => {
      if (state === 'active' && !operation.current.task && !latest.current.disabled) check();
    });
    return () => {
      subscriptionListener.remove();
      const pending = operation.current.task;
      operation.current = { task: null, version: operation.current.version + 1 };
      if (pending === 'login') void chatGpt.cancelLogin().catch(() => {});
      latest.current.onBusyChange(false);
    };
  }, []);

  async function fetchModels(version: number, preferred: string | null) {
    try {
      const ids = await chatGpt.listModels();
      if (!current(version)) return;
      setModels(ids);
      setSelected(
        (previous) =>
          ids.find((id) => id === previous) ??
          ids.find((id) => id === preferred) ??
          (ids.length === 1 ? ids[0] : null),
      );
      if (!ids.length) setMessage('当前账号没有返回可用模型。可稍后重新获取。');
    } catch (error) {
      if (!current(version)) return;
      // A list request can discover a revoked or expired session.
      setModels([]);
      setSelected(null);
      const state = await refreshSession(version);
      if (!state.authorized) throw new Error('ChatGPT 套餐连接已失效，请重新授权。');
      throw error;
    }
  }

  function login(id: string | null) {
    setDialog(null);
    void run('login', async (version) => {
      const oldId = lastAccount.current;
      let granted: boolean;
      try {
        granted = await chatGpt.signIn(id);
      } catch (error) {
        if (current(version)) await refreshSession(version);
        throw error;
      }
      if (!current(version)) return;
      const state = await refreshSession(version);
      if (!current(version)) return;
      if (
        state.id !== (latest.current.subscription.activeAccountId ?? oldId) &&
        latest.current.subscription.activeModel
      ) {
        await latest.current.subscription.onUse(null);
      }
      if (!current(version)) return;
      if (!granted || !state.authorized) {
        setMessage('本次登录未获得套餐用量授权。可以重新授权或选择 API 连接。');
        return;
      }
      operation.current.task = 'models';
      setTask('models');
      latest.current.onBusyChange(false);
      const seen = await seenWelcome().catch((): string[] => []);
      if (!current(version)) return;
      if (state.id && !seen.includes(state.id)) {
        welcomeFor.current = state.id;
        setDialog('welcome');
      }
      await fetchModels(
        version,
        state.id === oldId ? latest.current.subscription.activeModel : null,
      );
    });
  }

  function cancel() {
    void run('cancel', async (version) => {
      await chatGpt.cancelLogin();
      await refreshSession(version);
      if (current(version)) setMessage('已取消本次登录。');
    });
  }

  function logout() {
    void run('logout', async (version) => {
      const wasActive = !!latest.current.subscription.activeModel;
      try {
        await chatGpt.signOut();
        if (wasActive) await latest.current.subscription.onUse(null);
      } finally {
        if (current(version)) await refreshSession(version);
      }
      if (current(version)) setMessage('已退出此设备上的 ChatGPT 连接。');
    });
  }

  function activate() {
    if (!selected || !connected || !models.includes(selected)) return;
    const choice = selected;
    void run('activate', async (version) => {
      const state = await refreshSession(version);
      if (!current(version)) return;
      if (!state.authorized || state.id !== accountId)
        throw new Error('账号连接已变更，请重新连接并选择模型。');
      await latest.current.subscription.onUse(choice);
      if (current(version)) setMessage('已启用 ChatGPT 套餐。');
    });
  }

  function closeDialog() {
    const id = dialog === 'welcome' ? welcomeFor.current : null;
    setDialog(null);
    if (id) {
      welcomeFor.current = null;
      void seenWelcome()
        .then((ids) =>
          SecureStore.setItemAsync(welcomeKey, JSON.stringify([...new Set([...ids, id])])),
        )
        .catch(() => {});
    }
  }

  const blocked = disabled || !!task;
  const label = accounts.find((account) => account.id === accountId)?.label;
  const routeModel = subscription.activeModel;
  const wrongAccount =
    !!routeModel &&
    !!subscription.activeAccountId &&
    !!accountId &&
    subscription.activeAccountId !== accountId;
  const activeModel = wrongAccount ? null : routeModel;
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" variant="titleLarge" style={styles.heading}>
        ChatGPT 套餐
      </Text>
      <Text variant="bodyMedium" style={styles.body}>
        使用符合条件的 ChatGPT Plus 或 Pro
        账号授权，启用后，本应用的模型请求会使用该账号的套餐额度。
      </Text>
      {connected === null && (
        <Text style={styles.note}>{task === 'check' ? '正在检查连接…' : '连接状态尚未确认。'}</Text>
      )}
      {wrongAccount && (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          已配置的模型属于另一账号。请重新连接原账号，或选择并启用当前账号的模型。
        </Text>
      )}
      {connected === true && (
        <>
          <Text variant="labelLarge" style={styles.body}>
            已连接{label ? ` · ${label}` : ''}
          </Text>
          {activeModel && <Text style={styles.note}>当前模型 · {activeModel}</Text>}
          <View style={styles.actions}>
            {!!models.length && (
              <Button
                mode="outlined"
                textColor={colors.blue}
                disabled={blocked}
                accessibilityLabel="选择 ChatGPT 模型"
                onPress={() => setDialog('models')}
              >
                {selected || '选择模型'}
              </Button>
            )}
            <Button
              textColor={colors.blue}
              loading={task === 'models'}
              disabled={blocked}
              accessibilityLabel="获取 ChatGPT 模型"
              onPress={() => void run('models', (v) => fetchModels(v, activeModel))}
            >
              {models.length ? '重新获取模型' : '获取模型'}
            </Button>
          </View>
          {selected && selected !== activeModel && (
            <Button
              mode="contained"
              buttonColor={colors.blue}
              accessibilityLabel="启用 ChatGPT 模型"
              onPress={activate}
              disabled={blocked}
              loading={task === 'activate'}
              style={styles.start}
            >
              启用所选模型
            </Button>
          )}
        </>
      )}
      {connected === false && routeModel && (
        <Text style={styles.note}>当前模型需要重新授权后才能使用。</Text>
      )}
      {connected === false && task !== 'login' && (
        <Button
          mode="contained"
          buttonColor="#000000"
          textColor="#FFFFFF"
          accessibilityLabel="Continue with ChatGPT"
          icon={() => (
            <Image
              accessible={false}
              source={require('../assets/chatgpt-signin-logo.png')}
              style={styles.brand}
            />
          )}
          contentStyle={styles.touch}
          disabled={blocked}
          style={styles.start}
          onPress={() => (accounts.length ? setDialog('accounts') : login(null))}
        >
          Continue with ChatGPT
        </Button>
      )}
      {connected === null && task !== 'check' && (
        <Button
          textColor={colors.blue}
          disabled={blocked}
          accessibilityLabel="重新检查 ChatGPT 连接"
          onPress={check}
          style={styles.start}
        >
          重新检查连接
        </Button>
      )}
      {task === 'login' && (
        <View style={styles.actions}>
          <Text style={styles.note}>正在完成 ChatGPT 授权…</Text>
          <Button textColor={colors.blue} accessibilityLabel="取消 ChatGPT 登录" onPress={cancel}>
            取消登录
          </Button>
        </View>
      )}
      {(connected || accountId) && (
        <View style={styles.actions}>
          <Button
            textColor={colors.blue}
            disabled={blocked}
            onPress={() => setDialog('accounts')}
            accessibilityLabel="切换 ChatGPT 账号"
          >
            切换账号
          </Button>
          <Button
            textColor={colors.body}
            disabled={blocked}
            loading={task === 'logout'}
            onPress={logout}
            accessibilityLabel="退出 ChatGPT 登录"
          >
            退出登录
          </Button>
        </View>
      )}
      {(connected || routeModel) && (
        <Button
          textColor={colors.blue}
          icon={materialIcon('open-in-new')}
          style={styles.start}
          accessibilityLabel="管理 ChatGPT 用量"
          onPress={() => {
            void Linking.openURL(usageUrl).catch(() =>
              setMessage('无法打开 ChatGPT 用量设置，请检查浏览器。'),
            );
          }}
        >
          管理 ChatGPT 用量
        </Button>
      )}
      {!!routeModel && !!accountId && (
        <Text style={styles.note}>退出此账号后将恢复{fallbackLabel}。</Text>
      )}
      {!!message && (
        <Text accessibilityLiveRegion="polite" style={styles.note}>
          {message}
        </Text>
      )}
      <Portal>
        <Dialog visible={dialog !== null} onDismiss={closeDialog} style={styles.dialog}>
          <Dialog.Title>
            {dialog === 'accounts'
              ? '选择 ChatGPT 账号'
              : dialog === 'models'
                ? '选择 ChatGPT 模型'
                : 'ChatGPT 套餐已授权'}
          </Dialog.Title>
          {dialog === 'welcome' && (
            <Dialog.Content>
              <Text variant="bodyMedium" style={styles.body}>
                选择并启用模型后，符合条件的请求会使用你的 ChatGPT 套餐。你可以在 ChatGPT
                的用量设置中查看和管理额度。
              </Text>
            </Dialog.Content>
          )}
          {dialog === 'accounts' && (
            <>
              <Dialog.Content>
                <Text style={styles.note}>换用其他账号后，需要重新选择并启用模型。</Text>
              </Dialog.Content>
              <Dialog.ScrollArea style={styles.list}>
                <FlatList
                  data={accounts}
                  keyExtractor={(a) => a.id}
                  keyboardShouldPersistTaps="handled"
                  renderItem={({ item }) => (
                    <List.Item
                      title={item.label || '已保存的账号'}
                      description={item.id === accountId ? '当前账号' : undefined}
                      accessibilityRole="button"
                      accessibilityLabel={`连接账号 ${item.label}`}
                      onPress={() => login(item.id)}
                    />
                  )}
                  ListFooterComponent={
                    <List.Item
                      title="使用其他 ChatGPT 账号"
                      accessibilityLabel="使用其他 ChatGPT 账号"
                      accessibilityRole="button"
                      left={(props) => <List.Icon {...props} icon={materialIcon('add')} />}
                      onPress={() => login(null)}
                    />
                  }
                />
              </Dialog.ScrollArea>
            </>
          )}
          {dialog === 'models' && (
            <Dialog.ScrollArea style={styles.list}>
              <FlatList
                data={models}
                keyExtractor={(id) => id}
                keyboardShouldPersistTaps="handled"
                renderItem={({ item }) => (
                  <List.Item
                    title={item}
                    titleNumberOfLines={2}
                    accessibilityLabel={`选择 ChatGPT 模型 ${item}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: item === selected }}
                    right={
                      item === selected
                        ? (props) => (
                            <List.Icon
                              {...props}
                              icon={materialIcon('check')}
                              color={colors.blue}
                            />
                          )
                        : undefined
                    }
                    onPress={() => {
                      setSelected(item);
                      setDialog(null);
                    }}
                  />
                )}
              />
            </Dialog.ScrollArea>
          )}
          <Dialog.Actions>
            <Button onPress={closeDialog}>{dialog === 'welcome' ? '知道了' : '关闭'}</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 20, padding: 18, gap: 10 },
  heading: { color: colors.ink, fontSize: 21, lineHeight: 29, fontWeight: '400' },
  body: { color: colors.body, lineHeight: 21 },
  note: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  actions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  start: { alignSelf: 'flex-start', maxWidth: '100%' },
  touch: { minHeight: 46 },
  brand: { height: 21, width: 21 },
  dialog: {
    width: '90%',
    alignSelf: 'center',
    maxWidth: 440,
    maxHeight: '85%',
    marginHorizontal: 0,
  },
  list: { maxHeight: 320, paddingHorizontal: 8 },
});
