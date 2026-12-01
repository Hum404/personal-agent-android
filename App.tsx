import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, StyleSheet, View, useWindowDimensions } from 'react-native';
import {
  NavigationContainer,
  StackActions,
  createNavigationContainerRef,
} from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import {
  Button,
  Dialog,
  Drawer,
  IconButton,
  PaperProvider,
  Portal,
  Snackbar,
  Text,
} from 'react-native-paper';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

import Workbench from './src/Workbench';
import AgentStudio from './src/AgentStudio';
import { useReducedMotion } from './src/motion';
import {
  getAgent, getSkill, type AgentId, type CustomAgent, type CustomSkill, type SkillDefinition,
} from './src/agentSkills';
import DeviceTaskDialog from './src/DeviceTaskDialog';
import { deviceControl, type DeviceApp } from './src/deviceControl';
import PhoneGoalDialog from './src/PhoneGoalDialog';
import { makeGoalModelPlanner, runPhoneGoal } from './src/phoneGoal';
import { resolvePhoneGoalRequest } from './src/phoneGoalIntent';
import { CalendarSaveDialog } from './src/CalendarSaveDialog';
import ChatWebPreview from './src/ChatWebPreview';
import { SettingsScreen, HistoryScreen } from './src/SecondaryScreens';
import { colors, materialIcon, navigationTheme, paperTheme } from './src/theme';
import { executeAction } from './src/actions';
import { planInChat, planReply, type AgentAction, type AgentReply } from './src/engine';
import { isClaudeEndpoint, planClaudeReply } from './src/claudeApi';
import { localPreferences, type ModelPreferences } from './src/modelPreferences';
import { chatGpt, supportsChatGpt } from './src/chatGpt';
import { planSubscriptionReply } from './src/subscriptionReply';
import {
  loadConversations,
  loadAgentLibrary,
  updateAgentLibrary,
  loadModelPreferences,
  saveConversations,
  saveModelPreferences,
  type Conversation,
  type ActionStatus,
  type StoredMessage,
  type AgentLibrary,
} from './src/storage';

type Routes = { Workbench: undefined; History: undefined; Settings: undefined };
type ActionTarget = { chatId: string; messageId: string };
type GoalEditor = { initialGoal: string; app?: string; fromChat?: { id: string; prompt: string } };
type Review = { action: null } | (ActionTarget & {
  action: Extract<AgentAction, { type: 'device' | 'calendar' | 'maps' | 'search' }>;
});
function withActionStatus(chats: Conversation[], target: ActionTarget, status: ActionStatus, text?: string): Conversation[] {
  return chats.map((chat) => {
    if (chat.id !== target.chatId) return chat;
    const messages = chat.messages.map((m) => m.id === target.messageId ? { ...m, actionStatus: status } : m);
    if (text) messages.push({ role: 'assistant', id: makeId(), text });
    return { ...chat, messages, updatedAt: Date.now() };
  });
}
const Stack = createNativeStackNavigator<Routes>();
const nav = createNavigationContainerRef<Routes>();
const titles = { Workbench: 'Ada', History: '对话记录', Settings: '模型设置' };
const makeId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
function replaceItem<T extends { id: string }>(items: T[], next: T): T[] {
  return items.some((item) => item.id === next.id)
    ? items.map((item) => item.id === next.id ? next : item)
    : [...items, next];
}

function Header({
  page,
  onMenu,
  onSettings,
  ready,
}: {
  page: keyof Routes;
  onMenu: () => void;
  onSettings: () => void;
  ready: boolean;
}) {
  const home = page === 'Workbench';
  return (
    <View style={styles.header}>
      <View style={styles.headerSide}>
        <IconButton
          icon={materialIcon(home ? 'menu' : 'arrow-back')}
          iconColor={colors.body}
          accessibilityLabel={home ? '打开菜单' : '返回'}
          disabled={home && !ready}
          onPress={home ? onMenu : () => nav.goBack()}
        />
      </View>
      <Text variant="titleLarge" accessibilityRole="header" style={styles.headerTitle}>
        {titles[page]}
      </Text>
      <View style={styles.headerSide}>
        {home && (
          <IconButton
            icon={materialIcon('person-outline')}
            iconColor="#305C87"
            containerColor="#DBE8F6"
            size={21}
            accessibilityLabel="模型设置"
            disabled={!ready}
            style={styles.profile}
            onPress={onSettings}
          />
        )}
      </View>
    </View>
  );
}

function Shell({ reducedMotion }: { reducedMotion: boolean }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [studio, setStudio] = useState<'agents' | 'skills' | null>(null);
  const [library, setLibrary] = useState<AgentLibrary>({ agents: [], skills: [] });
  const [newChatAgent, setNewChatAgent] = useState<AgentId>('ada');
  const [skillId, setSkillId] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [goalEditor, setGoalEditor] = useState<GoalEditor | null>(null);
  const goalReceipt = useRef<ActionTarget | null>(null);
  const reviewRef = useRef<Review | null>(null);
  const [chats, setChats] = useState<Conversation[]>([]);
  const chatsRef = useRef<Conversation[]>([]);
  const [preferences, setPreferences] = useState<ModelPreferences>(localPreferences);
  const { subscription } = preferences;
  const config = preferences.apiPaused ? null : preferences.api;
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const historyReadable = useRef(false);
  const [newVersion, setNewVersion] = useState(0);
  const [error, setError] = useState('');
  const requests = useRef(new Map<string, AbortController>());
  const locked = useRef(new Set<string>());
  const [, rerender] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.allSettled([loadConversations(), loadModelPreferences(), loadAgentLibrary()]).then(([history, profile, savedLibrary]) => {
      if (!live) return;
      if (history.status === 'fulfilled') {
        historyReadable.current = true;
        chatsRef.current = history.value;
        setChats(history.value);
      }
      if (profile.status === 'fulfilled') setPreferences(profile.value);
      if (savedLibrary.status === 'fulfilled') setLibrary(savedLibrary.value);
      if (history.status === 'rejected') {
        setError('未能读取对话记录，新对话将暂存在本次会话中。');
      } else if (profile.status === 'rejected') {
        setError('未能读取模型配置，当前使用本地模式。');
      } else if (savedLibrary.status === 'rejected') {
        setError('未能读取自建 Agent 和技能，内置选项仍可使用。');
      }
      setReady(true);
    });
    return () => {
      live = false;
      for (const ctrl of requests.current.values()) ctrl.abort();
    };
  }, []);
  const applyChange = useCallback((fn: (old: Conversation[]) => Conversation[]) => {
    const next = fn(chatsRef.current);
    chatsRef.current = next;
    setChats(next);
    return next;
  }, []);
  const mutate = useCallback((fn: (old: Conversation[]) => Conversation[]) => {
    const next = applyChange(fn);
    if (historyReadable.current) {
      void saveConversations(next).catch(() => setError('本次更改未能保存到设备。'));
    }
  }, [applyChange]);
  function selectChat(id: string | null) {
    if (activeRef.current !== id || id === null) setSkillId(null);
    if (id === null) setNewChatAgent('ada');
    activeRef.current = id;
    setActive(id);
  }
  function go(page: keyof Routes) {
    Keyboard.dismiss();
    setMenuOpen(false);
    if (!nav.isReady() || nav.getCurrentRoute()?.name === page) return;
    if (page === 'Workbench') nav.dispatch(StackActions.popToTop());
    else nav.navigate(page);
  }
  function newChat() {
    selectChat(null);
    setNewVersion((v) => v + 1);
    go('Workbench');
  }
  function openChat(id: string) {
    selectChat(id);
    go('Workbench');
  }
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (reviewRef.current || studio || goalEditor) return false;
      if (menuOpen) {
        setMenuOpen(false);
        return true;
      }
      if (nav.getCurrentRoute()?.name === 'Workbench' && activeRef.current) {
        selectChat(null);
        return true;
      }
      return false;
    });
    return () => listener.remove();
  }, [menuOpen, studio, goalEditor]);
  const chat = chats.find((v) => v.id === active);
  const agent = getAgent(chat ? chat.agentId : newChatAgent, library.agents);
  const skill = skillId ? getSkill(skillId, library.skills) ?? null : null;
  const updateChat = (id: string, fn: (v: Conversation) => Conversation) =>
    mutate((old) => old.map((v) => (v.id === id ? fn(v) : v)));
  const append = (id: string, msg: StoredMessage) =>
    updateChat(id, (v) => ({ ...v, updatedAt: Date.now(), messages: [...v.messages, msg] }));

  function openPhoneGoal(editor: GoalEditor = { initialGoal: '' }) {
    if (!ready || reviewRef.current || goalEditor) return;
    Keyboard.dismiss();
    setMenuOpen(false);
    setStudio(null);
    goalReceipt.current = null;
    setGoalEditor(editor);
  }
  async function runGoal(goal: string, app: DeviceApp, onProgress: (message: string) => void,
    signal: AbortSignal, shareControls: boolean): Promise<string> {
    if (!goalEditor || !deviceControl) throw new Error('请使用 Ada 安卓安装包操控手机。');
    if (signal.aborted) throw new Error('手机任务已停止。');
    const modelPlanner = !shareControls ? undefined : subscription
      ? makeGoalModelPlanner({ model: subscription.model, transport: chatGpt.forAccount(subscription.accountId) })
      : config ? makeGoalModelPlanner({ config }) : undefined;
    if (shareControls && !modelPlanner) throw new Error('当前没有已连接的模型，请选择本机规划。');
    const id = goalEditor.fromChat?.id ?? activeRef.current ?? makeId();
    const row = { id: makeId(), role: 'assistant' as const, text: '手机任务「' + app.label + '」已发起，尚无已核验的结果。' };
    const newMessages: StoredMessage[] = [];
    if (goal !== goalEditor.fromChat?.prompt) newMessages.push({ id: makeId(), role: 'user', text: goal });
    newMessages.push(row);
    goalReceipt.current = { chatId: id, messageId: row.id };
    mutate((old) => {
      const existing = old.find((c) => c.id === id);
      const next = existing ? { ...existing, updatedAt: Date.now(), messages: [...existing.messages, ...newMessages] }
        : { id, title: Array.from(goal).slice(0, 34).join(''), agentId: agent.id, updatedAt: Date.now(), messages: newMessages };
      return [next, ...old.filter((c) => c.id !== id)];
    });
    selectChat(id);
    const result = await runPhoneGoal({ goal, appLabel: app.label, packageName: app.packageName, bridge: deviceControl,
      modelPlanner, shareControls, signal, onProgress });
    const trace = result.history.join(' → ');
    return trace ? result.message + '\n' + trace : result.message;
  }
  function recordGoalResult(text: string) {
    const target = goalReceipt.current;
    if (!target) return;
    goalReceipt.current = null;
    updateChat(target.chatId, (c) => ({ ...c, updatedAt: Date.now(),
      messages: c.messages.map((m) => m.id === target.messageId ? { ...m, text } : m),
    }));
  }
  function openStudio(tab: 'agents' | 'skills') {
    if (!ready || reviewRef.current || (active && requests.current.has(active))) return;
    Keyboard.dismiss();
    setMenuOpen(false);
    setStudio(tab);
  }
  function selectAgent(id: AgentId) {
    if (agent.id !== id) {
      setSkillId(null);
      if (active) updateChat(active, (item) => ({ ...item, agentId: id }));
      else setNewChatAgent(id);
    }
    setStudio(null);
  }
  function selectSkill(next: SkillDefinition) {
    setSkillId(next.id);
    setStudio(null);
  }
  async function saveCustom(skill: CustomSkill) {
    setLibrary(await updateAgentLibrary((old) => ({
      ...old, skills: replaceItem(old.skills, skill),
    })));
  }
  async function deleteCustom(id: string) {
    setLibrary(await updateAgentLibrary((old) => ({ ...old, skills: old.skills.filter((s) => s.id !== id) })));
    setSkillId((current) => current === id ? null : current);
  }
  async function saveAgent(profile: CustomAgent) {
    setLibrary(await updateAgentLibrary((old) => ({
      ...old, agents: replaceItem(old.agents, profile),
    })));
  }
  async function deleteAgent(id: AgentId) {
    setLibrary(await updateAgentLibrary((old) => ({ ...old, agents: old.agents.filter((a) => a.id !== id) })));
    setNewChatAgent((current) => current === id ? 'ada' : current);
    if (chatsRef.current.some((item) => item.agentId === id)) {
      mutate((old) => old.map((item) => item.agentId === id ? { ...item, agentId: 'ada' } : item));
    }
  }
  async function send(value: string) {
    const prompt = value.trim();
    if (!ready || !prompt) return;
    const current = chatsRef.current.find((item) => item.id === activeRef.current);
    const id = current?.id ?? makeId();
    if (requests.current.has(id)) return;
    const ctrl = new AbortController();
    requests.current.set(id, ctrl);
    rerender((v) => v + 1);
    const sender = getAgent(current ? current.agentId : newChatAgent, library.agents);
    const context = { agentId: sender.id, agent: sender, skill };
    const attribution = { agentId: sender.id, agentName: sender.name, ...(skill ? { skillName: skill.name } : {}) };
    setSkillId(null);
    const input: StoredMessage = { role: 'user', id: makeId(), text: prompt, ...attribution };
    const cancelling = !skill && /^(?:取消|算了|不用了|停止|cancel)[。！!]?$/i.test(prompt);
    const previous = (current?.messages || []).map((m) =>
      cancelling && m.actionStatus === 'pending' && !locked.current.has(m.id)
        ? { ...m, actionStatus: 'cancelled' as const }
        : m,
    );
    const messages = [...previous, input];
    const updated: Conversation = {
      id,
      agentId: sender.id,
      title: current?.title || Array.from(prompt).slice(0, 34).join(''),
      updatedAt: Date.now(),
      messages,
    };
    mutate((old) => [updated, ...old.filter((v) => v.id !== id)]);
    selectChat(id);
    try {
      const phoneGoal = !skill && await resolvePhoneGoalRequest(prompt, deviceControl?.getApps.bind(deviceControl));
      if (ctrl.signal.aborted) return;
      if (phoneGoal) {
        openPhoneGoal({ initialGoal: phoneGoal.goal, app: phoneGoal.app, fromChat: { id, prompt } });
        return;
      }
      const history = messages.map((m) => ({
        role: m.role,
        content:
          (config || subscription) && m.action
            ? m.text + '\n手机操作记录 ' + JSON.stringify({
                action: m.action,
                status: m.actionStatus,
              })
            : m.text,
      }));
      let result: AgentReply;
      const inChat = cancelling ? {
        text: previous.some((m, i) => m.actionStatus !== current?.messages[i].actionStatus)
          ? '已取消这段对话中待确认的操作。' : '当前没有待取消的操作。',
      } : planInChat(history, undefined, context);
      if (inChat) {
        result = inChat;
      } else if (subscription) {
        result = await planSubscriptionReply(
          history,
          subscription.model,
          chatGpt.forAccount(subscription.accountId),
          ctrl.signal,
          context,
        );
      } else if (config && isClaudeEndpoint(config.baseUrl)) {
        result = await planClaudeReply(history, config, ctrl.signal, context);
      } else {
        result = await planReply(history, config, ctrl.signal, context);
      }
      if (!ctrl.signal.aborted)
        append(id, {
          id: makeId(),
          role: 'assistant',
          text: result.text,
          ...attribution,
          ...(result.action ? { action: result.action, actionStatus: 'pending' as const } : {}),
        });
    } catch (e) {
      if (!ctrl.signal.aborted)
        append(id, {
          id: makeId(),
          role: 'assistant',
          text: e instanceof Error ? e.message : '请求失败，请重试。',
          ...attribution,
          ...(subscription ? { subscriptionError: true } : {}),
        });
    } finally {
      if (requests.current.get(id) === ctrl) requests.current.delete(id);
      rerender((v) => v + 1);
    }
  }
  function stop() {
    if (!chat) return;
    const ctrl = requests.current.get(chat.id);
    if (!ctrl) return;
    ctrl.abort();
    requests.current.delete(chat.id);
    append(chat.id, { role: 'assistant', id: makeId(), text: '已停止生成。' });
    rerender((v) => v + 1);
  }
  function remove(id: string) {
    requests.current.get(id)?.abort();
    requests.current.delete(id);
    if (activeRef.current === id) selectChat(null);
    mutate((old) => old.filter((v) => v.id !== id));
  }
  function openReview(next: Review) {
    Keyboard.dismiss();
    setMenuOpen(false);
    reviewRef.current = next;
    setReview(next);
  }
  function browseDevice() {
    if (!reviewRef.current) openReview({ action: null });
  }
  function closeReview(current: Review) {
    if (reviewRef.current !== current) return;
    if (current.action) locked.current.delete(current.messageId);
    reviewRef.current = null;
    setReview(null);
  }
  function recordOutcome(target: ActionTarget, status: ActionStatus, text?: string) {
    const current = chatsRef.current.find((c) => c.id === target.chatId)?.messages.find((m) => m.id === target.messageId);
    if (!current) return;
    const previous = current.actionStatus;
    if ((previous === 'previewed' && status === 'externalOpened') || (previous === 'externalOpened' && status === 'previewed')) {
      status = 'previewedAndExternal';
    } else if (previous !== 'pending' && !(previous === 'saveUnconfirmed' && status === 'saved')) {
      return;
    }
    mutate((old) => withActionStatus(old, target, status, text));
  }
  async function beforeCalendarInsert(current: Review) {
    if (reviewRef.current !== current || !('chatId' in current) || current.action.type !== 'calendar' || !historyReadable.current) {
      throw new Error('未能保存日程操作记录。');
    }
    const message = chatsRef.current.find((c) => c.id === current.chatId)?.messages.find((m) => m.id === current.messageId);
    if (message?.actionStatus !== 'pending') throw new Error('此日程已提交过保存请求。');
    // If Android kills Ada after insertion, the restored card must not offer the same write again.
    const snapshot = applyChange((old) => withActionStatus(old, current, 'saveUnconfirmed'));
    try {
      await saveConversations(snapshot);
    } catch {
      mutate((old) => withActionStatus(old, current, 'pending'));
      throw new Error('未能保存日程操作记录。');
    }
    if (reviewRef.current !== current) throw new Error('日程确认已关闭。');
  }
  function finishReview(current: Review, status: ActionStatus, text?: string) {
    if (reviewRef.current !== current || !current.action) return;
    recordOutcome(current, status, text);
    closeReview(current);
  }
  function deviceStarted(current: Review, app: DeviceApp) {
    if (reviewRef.current !== current) return;
    if (current.action?.type === 'device') {
      const hasSteps = current.action.steps.length > 0;
      const text = hasSteps ? '已启动「' + app.label + '」的任务，请在应用内逐步确认。' : '已打开「' + app.label + '」。';
      finishReview(current, hasSteps ? 'started' : 'opened', text);
    } else if (!current.action) {
      setError('已打开「' + app.label + '」。');
      closeReview(current);
    }
  }
  async function confirm(msg: StoredMessage) {
    if (!chat || reviewRef.current || locked.current.has(msg.id)) return;
    const current = chatsRef.current.find((c) => c.id === chat.id)?.messages.find((m) => m.id === msg.id);
    const action = current?.action;
    if (!action) return;
    const canReopen = (action.type === 'search' || action.type === 'maps') &&
      (current.actionStatus === 'previewed' || current.actionStatus === 'externalOpened' || current.actionStatus === 'previewedAndExternal');
    if (current.actionStatus !== 'pending' && !canReopen) return;
    const target = { chatId: chat.id, messageId: msg.id };
    locked.current.add(msg.id);
    if (action.type !== 'settings' && action.type !== 'dial') {
      openReview({ action, ...target });
      return;
    }
    rerender((v) => v + 1);
    try {
      const result = await executeAction(action);
      if (result.status === 'opened') recordOutcome(target, 'opened', result.message);
      else setError(result.message);
    } finally {
      locked.current.delete(msg.id);
      rerender((v) => v + 1);
    }
  }
  function cancel(msg: StoredMessage) {
    if (!chat || locked.current.has(msg.id)) return;
    updateChat(chat.id, (v) => ({
      ...v,
      updatedAt: Date.now(),
      messages: v.messages.map((m) =>
        m.id === msg.id && m.actionStatus === 'pending' ? { ...m, actionStatus: 'cancelled' } : m,
      ),
    }));
  }
  async function changePreferences(next: ModelPreferences) {
    await saveModelPreferences(next);
    setPreferences(next);
  }
  async function selectSubscription(model: string | null) {
    if (!model) return changePreferences({ api: preferences.api, subscription: null, apiPaused: true });
    const accountId = await chatGpt.getActiveAccountId();
    if (!accountId || !(await chatGpt.getConnected())) throw new Error('请先完成 ChatGPT 订阅授权。');
    await changePreferences({ api: preferences.api, subscription: { model, accountId } });
  }
  const sorted = [...chats].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <>
      <NavigationContainer ref={nav} theme={navigationTheme} documentTitle={{ enabled: false }}>
        <Stack.Navigator
          initialRouteName="Workbench"
          screenOptions={({ route }) => ({
            animation: reducedMotion ? 'none' : 'default',
            contentStyle: { backgroundColor: colors.surface },
            header: () => (
              <Header
                page={route.name}
                ready={ready}
                onMenu={() => {
                  Keyboard.dismiss();
                  setMenuOpen(true);
                }}
                onSettings={() => go('Settings')}
              />
            ),
          })}
        >
          <Stack.Screen name="Workbench">
            {() => (
              <Workbench
                chat={chat}
                agent={agent}
                agentId={agent.id}
                skill={skill}
                hasModel={!!(subscription || config)}
                onOpenAgents={() => openStudio('agents')}
                onOpenSkills={() => openStudio('skills')}
                onSelectSkill={selectSkill}
                onClearSkill={() => setSkillId(null)}
                modelName={
                  subscription ? 'ChatGPT 订阅 · ' + subscription.model : config?.model || '本地助手'
                }
                ready={ready}
                newVersion={newVersion}
                working={!!active && requests.current.has(active)}
                actionBusy={locked.current}
                onSend={send}
                onStop={stop}
                onConfirm={confirm}
                onCancel={cancel}
                onSettings={() => go('Settings')}
                onDevice={browseDevice}
                onPhoneGoal={() => openPhoneGoal()}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="History">
            {() => (
              <HistoryScreen
                conversations={sorted}
                onOpen={openChat}
                onDelete={remove}
                onNew={newChat}
              />
            )}
          </Stack.Screen>
          <Stack.Screen name="Settings">
            {() => (
              <SettingsScreen
                config={preferences.api}
                apiEnabled={!!config}
                subscription={{
                  supported: supportsChatGpt,
                  activeModel: subscription?.model ?? null,
                  activeAccountId: subscription?.accountId ?? null,
                  onUse: selectSubscription,
                }}
                onSave={async (next) => {
                  await changePreferences({ api: next, subscription: null });
                }}
              />
            )}
          </Stack.Screen>
        </Stack.Navigator>
      </NavigationContainer>
      <Portal>
        <Dialog visible={menuOpen} onDismiss={() => setMenuOpen(false)} style={styles.menu}>
          <Dialog.Title>Ada</Dialog.Title>
          <Dialog.Content style={styles.menuContent}>
            <Drawer.Item
              label="新对话"
              accessibilityLabel="新对话"
              icon={materialIcon('edit-note')}
              onPress={newChat}
            />
            <Drawer.Item
              label="操控手机"
              accessibilityLabel="操控手机"
              icon={materialIcon('touch-app')}
              onPress={() => openPhoneGoal()}
            />
            <Drawer.Item
              label="对话记录"
              accessibilityLabel="对话记录"
              icon={materialIcon('history')}
              onPress={() => go('History')}
            />
            <Drawer.Item
              label="模型设置"
              accessibilityLabel="打开模型设置"
              icon={materialIcon('tune')}
              onPress={() => go('Settings')}
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setMenuOpen(false)}>关闭</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
      <AgentStudio visible={studio !== null} initialTab={studio ?? 'agents'}
        onPhoneGoal={() => openPhoneGoal()}
        agentId={agent.id} customAgents={library.agents} customSkills={library.skills}
        onSelectAgent={selectAgent} onSelectSkill={selectSkill}
        onSaveCustom={saveCustom} onDeleteCustom={deleteCustom}
        onSaveAgent={saveAgent} onDeleteAgent={deleteAgent} onDismiss={() => setStudio(null)} />
      {goalEditor && <PhoneGoalDialog initialGoal={goalEditor.initialGoal} suggestedApp={goalEditor.app}
        modelName={subscription ? 'OpenAI · ' + subscription.model : config ? new URL(config.baseUrl).host + ' · ' + config.model : null}
        onRun={runGoal} onResult={recordGoalResult} onDismiss={() => setGoalEditor(null)} />}
      {review && (!review.action || review.action.type === 'device') && (
        <DeviceTaskDialog action={review.action} onStarted={(app) => deviceStarted(review, app)}
          onDismiss={() => closeReview(review)} />
      )}
      {review?.action?.type === 'calendar' && (
        <CalendarSaveDialog action={review.action} onDismiss={() => finishReview(review, 'cancelled')}
          onWillSave={() => beforeCalendarInsert(review)}
          onSaved={(message) => finishReview(review, 'saved', message)}
          onDraftOpened={(message) => finishReview(review, 'draftOpened', message)} />
      )}
      {review?.action && (review.action.type === 'search' || review.action.type === 'maps') && (
        <ChatWebPreview action={review.action} onDismiss={() => closeReview(review)}
          onPreviewed={() => {
            if (reviewRef.current === review) recordOutcome(review, 'previewed');
          }}
          onExternalOpened={() => {
            if (reviewRef.current === review) recordOutcome(review, 'externalOpened');
          }} />
      )}
      <Snackbar
        visible={!!error}
        onDismiss={() => setError('')}
        duration={6500}
        action={{ label: '关闭', onPress: () => setError('') }}
      >
        {error}
      </Snackbar>
    </>
  );
}

export default function App() {
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const theme = React.useMemo(() => reducedMotion
    ? { ...paperTheme, animation: { ...paperTheme.animation, scale: 0 } } : paperTheme, [reducedMotion]);
  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar style="dark" />
        <View style={[styles.frame, width > 580 && styles.wideFrame]}>
          <PaperProvider theme={theme}>
            <Shell reducedMotion={reducedMotion} />
          </PaperProvider>
        </View>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface },
  frame: { flex: 1, width: '100%', alignSelf: 'center', backgroundColor: colors.surface },
  wideFrame: {
    maxWidth: 640,
    marginVertical: 12,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    overflow: 'hidden',
  },
  header: {
    height: 64,
    paddingHorizontal: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
  },
  headerSide: { width: 48, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { color: colors.body, fontSize: 21, fontWeight: '400' },
  profile: { width: 36, height: 36, borderRadius: 18 },
  menu: {
    maxWidth: 380,
    width: '88%',
    alignSelf: 'center',
    marginHorizontal: 0,
    backgroundColor: '#F1F5FC',
  },
  menuContent: { paddingHorizontal: 8 },
});
