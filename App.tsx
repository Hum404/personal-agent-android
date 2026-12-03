import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Keyboard, Linking, StyleSheet, View, useWindowDimensions } from 'react-native';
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
import PhoneControlSettings from './src/PhoneControlSettings';
import RemindersScreen from './src/RemindersScreen';
import { handleReminderChat, type ReminderRecord, type ReminderContext } from './src/secretaryReminders';
import { personalMemoryIntent } from './src/personalMemory';
import { reminderBridge } from './src/reminderBridge';
import type { PhoneBackend } from './src/phoneBackend';
import { adbControl, deviceControl, type DeviceApp } from './src/deviceControl';
import { runChatAgent, makeChatAgentModel } from './src/chatAgent';
import { phoneTurn, type PendingPhoneTurn, type PhoneDecision } from './src/chatPhoneTurn';
import { TurnControls } from './src/TurnControls';
import { asksToContinue, asksWhyStopped, canResume, describeBlock, unfinishedTask } from './src/chatContinuation';
import { lookupPhoneWork, unfinishedPhoneWork } from './src/unfinishedPhoneWork';
import type { ChatTask, ChatTaskStep, ChatWorkspace, ChatPhoneAttempt } from './src/chatTaskTypes';
import { makeGoalModelPlanner, type GoalResult } from './src/phoneGoal';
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
  loadModelPreferences, loadPhoneBackend, savePhoneBackend,
  saveConversations,
  saveModelPreferences,
  personalMemoryStore,
  type Conversation,
  type ActionStatus,
  type StoredMessage,
  type AgentLibrary,
} from './src/storage';

type Routes = { Workbench: undefined; History: undefined; Settings: undefined; PhoneControl: undefined; Reminders: undefined };
type ActionTarget = { chatId: string; messageId: string };
type PhoneWait = { pending: PendingPhoneTurn; answer: (decision: PhoneDecision) => void };
type LiveTurn = { chatId: string; messageId: string; controller: AbortController; wait?: PhoneWait };
type ResumePhone = { pending: PendingPhoneTurn; decision: PhoneDecision };
const stopWords = /^(?:取消|算了|不用了|停止|停一下|停下|cancel|stop)[。！!]?$/i;
const agreeWords = /^(?:可以|好|好的|开始|继续|确认|同意|允许|允许这次操作|可以继续|继续吧|yes|ok)[。！!]?$/i;

function stopMessage(message: StoredMessage, reason: string): StoredMessage {
  const task = message.task;
  if (!task || (task.status !== 'running' && task.status !== 'awaiting')) return message;
  return { ...message, text:reason, task:{...task,status:'stopped',pending:undefined,
    ...(task.phone && !task.phone.outcome ? {phone:{...task.phone,outcome:'stopped',reason}} : {}),
    steps:task.steps.map(s => s.status === 'running' ? {...s,status:'interrupted'} : s)} };
}
function historyForModel(messages: StoredMessage[]) {
  return messages.filter(m => m.text || m.task).map(m => {
    const lines = [m.text];
    if (m.action) lines.push('手机操作记录 ' + JSON.stringify({action:m.action,status:m.actionStatus}));
    if (m.task) {
      const steps = m.task.steps.filter(s => s.summary).slice(-10)
        .map(s => [s.name,s.status,s.summary]);
      if (steps.length) lines.push('工具记录 ' + JSON.stringify(steps));
      if (m.task.status === 'interrupted' || m.task.status === 'stopped' || m.task.status === 'failed') lines.push('任务状态 ' + m.task.status);
    }
    return {role:m.role,content:lines.filter(Boolean).join('\n')};
  });
}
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
const titles = { Workbench: 'Ada', History: '对话记录', Settings: '模型设置', PhoneControl: '手机操控设置', Reminders: '我的提醒' };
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
  const [phoneBackend,setPhoneBackend] = useState<PhoneBackend>('accessibility');
  const backendRef = useRef<PhoneBackend>('accessibility');
  async function changeBackend(next: PhoneBackend) {
    await savePhoneBackend(next);
    backendRef.current = next;
    setPhoneBackend(next);
  }
  const [studio, setStudio] = useState<'agents' | 'skills' | null>(null);
  const [library, setLibrary] = useState<AgentLibrary>({ agents: [], skills: [] });
  const [newChatAgent, setNewChatAgent] = useState<AgentId>('ada');
  const [skillId, setSkillId] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const reviewRef = useRef<Review | null>(null);
  const [chats, setChats] = useState<Conversation[]>([]);
  const chatsRef = useRef<Conversation[]>([]);
  const [preferences, setPreferences] = useState<ModelPreferences>(localPreferences);
  const { subscription } = preferences;
  const config = preferences.apiPaused ? null : preferences.api;
  const [ready, setReady] = useState(false);
  const [navReady, setNavReady] = useState(false);
  const [reminderTarget, setReminderTarget] = useState<string | null>(null);
  const [reminders, setReminders] = useState<ReminderRecord[] | null>(null);
  const [reminderError,setReminderError] = useState('');
  const reminderRead = useRef(0);
  const refreshReminders = useCallback(async () => {
    const read = ++reminderRead.current;
    if (!reminderBridge) { setReminderError('提醒需要在安卓上的 Ada 中使用。'); return; }
    try {
      const rows = await reminderBridge.list();
      if (read === reminderRead.current) { setReminders(rows); setReminderError(''); }
    } catch {
      if (read === reminderRead.current) { setReminders(null); setReminderError('暂时无法读取本机提醒。'); }
    }
  },[]);
  useEffect(() => {
    void refreshReminders();
    const state = AppState.addEventListener('change', value => { if (value === 'active') void refreshReminders(); });
    return () => { state.remove(); reminderRead.current++; };
  },[refreshReminders]);
  const nextReminder = reminders?.filter(r => r.status === 'scheduled').sort((a,b) => a.dueAt-b.dueAt)[0];
  useEffect(() => {
    if (!nextReminder) return;
    // While the app is open, pick up Android's delivery or a delayed alarm.
    const timer = setTimeout(() => { if (AppState.currentState === 'active') void refreshReminders(); },
      Math.min(2_147_000_000,Math.max(15_000,nextReminder.dueAt-Date.now()+1500)));
    return () => clearTimeout(timer);
  },[nextReminder,refreshReminders]);
  useEffect(() => {
    let live = true, received = false;
    function handle(url: string | null) {
      const id = url?.match(/^ada:\/\/reminders\/([a-zA-Z0-9_-]{1,128})$/)?.[1];
      if (live && id) setReminderTarget(id);
    }
    const links = Linking.addEventListener('url', ({url}) => { received = true; handle(url); });
    void Linking.getInitialURL().then(url => { if (!received) handle(url); }).catch(()=>{});
    return () => { live = false; links.remove(); };
  },[]);
  const [active, setActive] = useState<string | null>(null);
  const activeRef = useRef<string | null>(null);
  const historyReadable = useRef(false);
  const [newVersion, setNewVersion] = useState(0);
  const [error, setError] = useState('');
  const requests = useRef(new Map<string, LiveTurn>());
  const locked = useRef(new Set<string>());
  const [, rerender] = useState(0);
  useEffect(() => {
    let live = true;
    Promise.allSettled([loadConversations(), loadModelPreferences(), loadAgentLibrary(), loadPhoneBackend()]).then(([history, profile, savedLibrary, savedBackend]) => {
      if (!live) return;
      if (savedBackend.status === 'fulfilled') {
        backendRef.current = savedBackend.value; setPhoneBackend(savedBackend.value);
      }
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
      for (const turn of requests.current.values()) turn.controller.abort();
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
    if (!ready || !navReady || !reminderTarget) return;
    if (chatsRef.current.some(c=>c.id===reminderTarget)) openChat(reminderTarget);
    else go('Reminders');
    setReminderTarget(null);
  },[ready,navReady,reminderTarget]);
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (reviewRef.current || studio) return false;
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
  }, [menuOpen, studio]);
  const chat = chats.find((v) => v.id === active);
  const agent = getAgent(chat ? chat.agentId : newChatAgent, library.agents);
  const skill = skillId ? getSkill(skillId, library.skills) ?? null : null;
  const updateChat = (id: string, fn: (v: Conversation) => Conversation) =>
    mutate((old) => old.map((v) => (v.id === id ? fn(v) : v)));
  const append = (id: string, msg: StoredMessage) =>
    updateChat(id, (v) => ({ ...v, updatedAt: Date.now(), messages: [...v.messages, msg] }));

  function openPhoneGoal() {
    setMenuOpen(false);
    setStudio(null);
    go('Workbench');
    void send('我想操作手机上的应用');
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
  function setTurn(turn: LiveTurn, change: (m: StoredMessage, task: ChatTask) => StoredMessage) {
    if (requests.current.get(turn.chatId) !== turn || turn.controller.signal.aborted) return;
    updateChat(turn.chatId, current => ({ ...current, updatedAt:Date.now(),
      messages:current.messages.map(m => m.id === turn.messageId && m.task ? change(m,m.task) : m) }));
  }

  function interrupt(turn: LiveTurn, reason: string) {
    turn.controller.abort();
    requests.current.delete(turn.chatId);
    updateChat(turn.chatId, c => ({ ...c, messages:c.messages.map(m =>
      m.id === turn.messageId ? stopMessage(m,reason) : m) }));
  }

  function askInChat(turn: LiveTurn, pending: PendingPhoneTurn): Promise<PhoneDecision> {
    const signal = turn.controller.signal;
    if (signal.aborted) return Promise.resolve({kind:'decline'});
    return new Promise(resolve => {
      const answer = (d: PhoneDecision) => {
        if (turn.wait?.answer !== answer) return;
        turn.wait = undefined;
        signal.removeEventListener('abort', abort);
        if (d.kind === 'decline' && !signal.aborted) {
          interrupt(turn, '已取消这次操作。');
        } else {
          setTurn(turn, (m,t) => ({...m,task:{...t,status:'running',pending:undefined}}));
        }
        resolve(d);
      };
      const abort = () => answer({kind:'decline'});
      turn.wait = {pending,answer};
      signal.addEventListener('abort', abort, {once:true});
      setTurn(turn, (m,t) => ({...m,text:'',task:{...t,status:'awaiting',pending,
        phone:{...t.phone,goal:pending.goal,...(pending.kind !== 'choose' ? {app:pending.app} : {})}}}));
    });
  }

  function applyStep(turn: LiveTurn, step: ChatTaskStep) {
    setTurn(turn, (m,t) => ({...m,task:{...t,steps:replaceItem(t.steps, step)}}));
  }

  function decidePhone(chatId: string, rendered: StoredMessage, decision: PhoneDecision) {
    const c = chatsRef.current.find(chat => chat.id === chatId);
    const row = c?.messages.find(m => m.id === rendered.id);
    const pending = row?.task?.pending;
    if (!c || !row || row.task?.status !== 'awaiting' || !pending || pending !== rendered.task?.pending) return;
    const live = requests.current.get(chatId);
    if (live) {
      if (live.messageId === row.id && live.wait?.pending === pending) live.wait.answer(decision);
      return;
    }
    if (decision.kind === 'decline') {
      updateChat(chatId, current => ({...current,messages:current.messages.map(m => m.id === row.id ? stopMessage(m,'已取消这次操作。') : m)}));
      return;
    }
    const turn: LiveTurn = {chatId,messageId:row.id,controller:new AbortController()};
    requests.current.set(chatId,turn);
    setTurn(turn,(m,t) => ({...m,text:'',task:{...t,status:'running',pending:undefined}}));
    void work(turn,c,row.task.prompt,null,{pending,decision});
  }

  function resumeTask(chatId: string, message: StoredMessage) {
    if (chatId !== activeRef.current || requests.current.has(chatId)) return;
    const task = chatsRef.current.find(c => c.id === chatId)?.messages.find(m => m.id === message.id)?.task;
    if (!canResume(task)) return;
    void send('继续', message.id);
  }

  async function send(value: string, resumeId?: string): Promise<void> {
    const prompt = value.trim();
    if (!ready || !prompt) return;
    let c = chatsRef.current.find(v => v.id === activeRef.current);
    const id = c?.id ?? makeId();
    const currentTurn = requests.current.get(id);
    const pendingRow = c?.messages.slice().reverse().find(m => m.task?.status === 'awaiting' && !!m.task.pending);
    if (pendingRow?.task?.pending) {
      const pending = pendingRow.task.pending;
      let decision: PhoneDecision | undefined;
      if (stopWords.test(prompt)) decision = {kind:'decline'};
      else if (pending.kind === 'approval' && (agreeWords.test(prompt) || (pending.offerResumeVisible && asksToContinue(prompt))))
        decision = {kind:pending.offerResumeVisible ? 'approveVisible' : 'approve'};
      else if (pending.kind === 'approval' && pending.offerResumeVisible && prompt === '重新打开应用') decision = {kind:'approve'};
      else if (pending.kind === 'permission' && /^(?:我?已(?:经)?开启了?|开好了|继续|好了)[。！!]?$/i.test(prompt)) decision = {kind:'refresh'};
      else if (pending.kind === 'choose' && prompt.length <= 40) {
        const candidate = pending.candidates.find(app => app.packageName === prompt || app.label === prompt);
        if (candidate || (!asksToContinue(prompt) && !/换个|算一下|帮我|改成|别做|取消|算了|先做|先去|重新|不做|请你/.test(prompt))) decision = {kind:'choose',app:candidate?.packageName ?? prompt};
      }
      if (asksToContinue(prompt) && !decision) {
        setError(pending.message);
        return;
      }
      if (decision) {
        append(id,{id:makeId(),role:'user',text:prompt});
        decidePhone(id,pendingRow,decision);
        return;
      }
    }
    const lastReply = c?.messages.slice().reverse().find(m => m.role === 'assistant');
    if (!resumeId && !skill && !currentTurn && !pendingRow) {
      const lookup = lookupPhoneWork(prompt,unfinishedPhoneWork(chatsRef.current),!c,lastReply?.workChoices);
      if (lookup) {
        const options = lookup.jobs.slice(0,9);
        if (lookup.kind === 'resume' && options.length === 1) {
          const original = options[0];
          openChat(original.chatId);
          if (requests.current.has(original.chatId) || chatsRef.current.find(chat=>chat.id===original.chatId)?.messages
              .some(m=>m.task?.status==='awaiting' && m.task.pending)) {
            setError('原对话中还有一项操作正在进行，已回到那段对话。');
            return;
          }
          return send(prompt,original.messageId);
        }
        const text = !lookup.jobs.length ? '没有找到符合条件、尚待续办的手机任务。' : [
          lookup.kind === 'list' ? '这些手机任务还没办完。' : '你想继续哪一件？',
          ...options.map((job,index)=>(index+1)+'．'+job.goal),
          '回复序号就可以接着办。',
        ].join('\n');
        const answer: StoredMessage = {id:makeId(),role:'assistant',text,
          workChoices:options.map(({chatId,messageId})=>({chatId,messageId}))};
        const next: Conversation = {...c,id,title:c?.title || prompt.slice(0,34),updatedAt:Date.now(),
          messages:[...(c?.messages || []),{id:makeId(),role:'user',text:prompt},answer]};
        mutate(old=>[next,...old.filter(v=>v.id!==id)]);
        selectChat(id);
        return;
      }
    }
    const continuing = !!resumeId || asksToContinue(prompt);
    if (currentTurn && continuing) {
      const task = c?.messages.find(m => m.id === currentTurn.messageId)?.task;
      setError(task?.phone?.progress || task?.steps.at(-1)?.summary || '正在执行原任务。');
      return;
    }
    const recoverable = !skill && (continuing || asksWhyStopped(prompt)) ?
      unfinishedTask(c?.messages ?? [],resumeId) : undefined;
    if (!currentTurn && !continuing && asksWhyStopped(prompt) && recoverable &&
        (recoverable.phone || recoverable.steps.some(step => step.name === '操控手机' || step.name === '应用内操作'))) {
      const answer: StoredMessage = {id:makeId(),role:'assistant',text:describeBlock(recoverable)};
      updateChat(id,v => ({...v,updatedAt:Date.now(),messages:[...v.messages,{id:makeId(),role:'user',text:prompt},answer]}));
      return;
    }
    const resume = continuing ? recoverable : undefined;
    const hasActiveQuestion = lastReply?.task?.status === 'awaiting' && !lastReply.task.pending;
    const taskPrompt = resume?.prompt ?? prompt;
    const completedPhone = resume?.steps.slice().reverse().find(s =>
      s.name === '应用内操作' && s.status === 'completed');
    const priorPhone = completedPhone && resume && (!resume.phone || resume.phone.outcome === 'verified' || resume.phone.outcome === 'observed') ? {
      goal:resume.prompt, status:'observed' as const, message:completedPhone.summary,
    } : undefined;
    const cancelling = !skill && stopWords.test(prompt);
    if (currentTurn) interrupt(currentTurn,cancelling ? '已停止。' : '已按你的新要求中止这一步。');
    else if (pendingRow) updateChat(id,v => ({...v,messages:v.messages.map(m => m.id === pendingRow.id ? stopMessage(m,'已按你的新要求中止这一步。') : m)}));
    c = chatsRef.current.find(v=>v.id === id);
    const sender = getAgent(c ? c.agentId : newChatAgent,library.agents);
    const attribution = {agentId:sender.id,agentName:sender.name,...(skill ? {skillName:skill.name} : {})};
    const input: StoredMessage = {id:makeId(),role:'user',text:prompt,...attribution};
    const previous = (c?.messages ?? []).map(m => hasActiveQuestion && m.id === lastReply?.id && m.task
      ? {...m,task:{...m.task,status:cancelling ? 'stopped' as const : 'completed' as const}}
      : cancelling && m.actionStatus === 'pending' && !locked.current.has(m.id)
      ? {...m,actionStatus:'cancelled' as const} : m);
    const row: StoredMessage = {id:makeId(),role:'assistant',text:'',...attribution,
      task:{prompt:taskPrompt,status:'running',steps:[],...(resume?.phone ? {phone:resume.phone} : {})}};
    if (cancelling) {
      delete row.task;
      row.text = currentTurn || pendingRow || previous.some((m,i) => m !== c?.messages[i]) ? '已停止。' : '当前没有正在进行的任务。';
    }
    const next: Conversation = {...c,id,agentId:sender.id,title:c?.title || Array.from(prompt).slice(0,34).join(''),
      updatedAt:Date.now(),messages:[...previous,input,row]};
    mutate(old => [next,...old.filter(v=>v.id !== id)]);
    selectChat(id);
    setSkillId(null);
    if (cancelling) return;
    const turn: LiveTurn = {chatId:id,messageId:row.id,controller:new AbortController()};
    requests.current.set(id,turn);
    void work(turn,next,taskPrompt,skill,undefined,priorPhone,resume?.phone);
  }

  async function work(turn: LiveTurn, c: Conversation, prompt: string, selectedSkill: SkillDefinition | null, resumed?: ResumePhone,
    priorPhone?: {goal:string;status:'observed';message:string}, retry?: ChatPhoneAttempt) {
    const { signal } = turn.controller;
    const sender = getAgent(c.agentId,library.agents);
    const context = {agentId:sender.id,agent:sender,skill:selectedSkill};
    const modelName = subscription ? 'OpenAI · '+subscription.model : config ? new URL(config.baseUrl).host+' · '+config.model : null;
    const source = subscription ? {model:subscription.model,transport:chatGpt.forAccount(subscription.accountId)} : config ? {config} : null;
    const rowIndex = c.messages.findIndex(m=>m.id===turn.messageId);
    const messages = historyForModel(rowIndex < 0 ? c.messages : c.messages.slice(0,rowIndex));
    if (messages.at(-1)?.role === 'user' && prompt !== messages.at(-1)?.content) {
      messages.push({role:'user',content:prompt});
    }
    const previousPhone = c.workspace?.lastPhoneApp && c.workspace?.lastPhoneGoal ?
      {app:c.workspace.lastPhoneApp,goal:c.workspace.lastPhoneGoal} : undefined;
    const activeNow = () => !signal.aborted && requests.current.get(c.id) === turn;
    async function saveWorkspace<K extends 'checklist' | 'draft'>(key: K, value: ChatWorkspace[K], expectedRevision?: number) {
      if (!activeNow()) throw new Error('任务已停止。');
      if (!historyReadable.current) throw new Error('无法保存到这段对话。');
      const previous = chatsRef.current.find(v => v.id === c.id)?.workspace;
      if (key === 'draft' && (previous?.draft?.revision ?? 0) !== expectedRevision) {
        throw new Error('工作稿已变化，请重新读取后再修改。');
      }
      const next = applyChange(old => old.map(v => v.id !== c.id ? v : {
        ...v, workspace:{checklist:[],...v.workspace,[key]:value},
      }));
      try {
        await saveConversations(next);
      } catch (error) {
        mutate(old => old.map(v => v.id !== c.id || v.workspace?.[key] !== value ? v : {
          ...v, workspace:{...v.workspace!,[key]:key === 'checklist' ? previous?.checklist ?? [] : previous?.draft},
        }));
        throw error;
      }
    }
    async function phone(app: string, goal: string, restored?: PendingPhoneTurn, restoredVisible = false): Promise<GoalResult> {
      const saved = retry ?? (resumed ? c.messages.find(m => m.id === turn.messageId)?.task?.phone : undefined);
      const checkpoint = saved?.goal === goal ? saved.checkpoint : undefined;
      const previousAttemptApp = saved?.goal === goal && (saved.progress ||
        (restored?.kind === 'approval' && restored.offerResumeVisible)) ? saved.app : undefined;
      let selected: DeviceApp | undefined;
      setTurn(turn, (m,t) => ({...m,task:{...t,phone:{goal,appHint:app,...(checkpoint ? {checkpoint} : {})}}}));
      const id = makeId();
      const result = await phoneTurn({goal,app,device:deviceControl,backend:()=>backendRef.current,adb:adbControl,previousApp:previousPhone?.app,
        signal,modelName,modelPlanner:source ? makeGoalModelPlanner(source) : undefined,restoredApproval:restored,restoredVisible,previousAttemptApp,resumeBrowse:checkpoint,
        ask:pending=>askInChat(turn,pending),onStart:async scope => {
          if (!activeNow()) throw new Error('任务已停止。');
          selected = scope;
          setTurn(turn,(m,t)=>({...m,task:{...t,phone:{...t.phone,goal,app:scope},pending:undefined,status:'running'}}));
          if (historyReadable.current) await saveConversations(chatsRef.current);
        },onBrowseCheckpoint:latest => setTurn(turn,(m,t)=>({...m,task:{...t,phone:{...t.phone,goal,checkpoint:latest}}})),
        onProgress:summary=>setTurn(turn,(m,t)=>({...m,task:{...t,phone:{...t.phone,goal,progress:summary},
          steps:replaceItem(t.steps,{id,name:'应用内操作',summary,status:'running'})}}))});
      setTurn(turn,(m,t)=>({...m,task:{...t,phone:{...t.phone,goal,reason:result.message,
        outcome:result.status === 'observed' ? (result.partial ? 'partial' : 'observed') : result.status === 'completed' ? 'verified' : result.status === 'stopped' ? 'stopped' : 'failed',
        checkpoint:result.browseCheckpoint ?? t.phone?.checkpoint ?? checkpoint}}}));
      if (selected && activeNow()) {
        applyStep(turn,{id,name:'应用内操作',summary:[...result.history,result.message].join(' → '),
          status:result.status==='completed' || result.status==='observed' ? 'completed' : result.status==='stopped' ? 'interrupted' : 'failed'});
        if (result.status === 'completed' || result.status === 'observed') {
          const scope = selected;
          updateChat(c.id,v=>({...v,workspace:{checklist:[],...v.workspace,lastPhoneApp:scope,lastPhoneGoal:goal}}));
        }
      }
      return result;
    }
    try {
      let reply: AgentReply & { awaitingInput?: boolean; reminder?: ReminderContext };
      const chatModel = source ? makeChatAgentModel(source) : undefined;
      const priorMessages = c.messages.slice(0,rowIndex);
      const reminderReply = !selectedSkill && !resumed && !priorPhone && !retry && !personalMemoryIntent(prompt)
        ? await handleReminderChat({text:prompt, chatId:c.id, requestId:turn.messageId, bridge:reminderBridge, signal,
            previous:priorMessages.slice(0,-1).at(-1)?.reminder, model:chatModel})
        : null;
      if (reminderReply) {
        reply = reminderReply;
        void refreshReminders();
      } else if (selectedSkill) {
        const local = planInChat(messages,undefined,context);
        reply = local ?? (subscription
          ? await planSubscriptionReply(messages,subscription.model,chatGpt.forAccount(subscription.accountId),signal,context)
          : config && isClaudeEndpoint(config.baseUrl) ? await planClaudeReply(messages,config,signal,context)
          : await planReply(messages,config,signal,context));
      } else {
        let resumedResult: (GoalResult & {goal:string}) | undefined;
        if (resumed) {
          const p = resumed.pending;
          const app = resumed.decision.kind === 'choose' ? resumed.decision.app : p.kind === 'choose' ? '' : p.app.packageName;
          resumedResult = {...await phone(app,p.goal,resumed.decision.kind === 'approve' || resumed.decision.kind === 'approveVisible' ? p : undefined,
            resumed.decision.kind === 'approveVisible'),goal:p.goal};
        }
        if (!activeNow()) return;
        const detectedPhone = resumed ? null : retry ? {app:retry.app?.packageName || retry.appHint,goal:retry.goal} :
          await resolvePhoneGoalRequest(prompt,deviceControl?.getApps.bind(deviceControl));
        reply = await runChatAgent({messages,notes:c.workspace?.checklist ?? [],memory:personalMemoryStore,
          model:chatModel,signal,context,detectedPhone,
          lastPhone:previousPhone,
          resumeAfterPhone:resumedResult ?? priorPhone,phone:(app,goal)=>phone(app,goal),
          onStep:step=>applyStep(turn,step),
          saveNotes:items=>saveWorkspace('checklist',items),
          draft:c.workspace?.draft,
          saveDraft:(next,expectedRevision)=>saveWorkspace('draft',next,expectedRevision ?? next.revision-1),
        });
      }
      setTurn(turn,(m,t) => {
        const failed = t.phone?.outcome === 'failed' || t.steps.some(step => step.status === 'failed');
        const status = reply.awaitingInput ? 'awaiting' : t.phone?.outcome === 'stopped' ? 'stopped' : failed ? 'failed' : 'completed';
        return {...m,text:reply.text,task:{...t,pending:undefined,status},
          ...(reply.reminder ? {reminder:reply.reminder} : {}),
          ...(reply.action ? {action:reply.action,actionStatus:'pending'} : {})};
      });
    } catch (err) {
      setTurn(turn,(m,t)=>({...m,text:err instanceof Error ? err.message : '这项任务暂时未能完成。',
        task:{...t,pending:undefined,status:'failed',steps:t.steps.map(s=>s.status==='running' ? {...s,status:'failed'} : s)},
        ...(subscription ? {subscriptionError:true} : {})}));
    } finally {
      if (requests.current.get(c.id) === turn) requests.current.delete(c.id);
      rerender(v=>v+1);
    }
  }

  function stop() {
    const turn = activeRef.current && requests.current.get(activeRef.current);
    if (turn) interrupt(turn,'已停止。已经完成的步骤保存在这段对话里。');
  }
  function remove(id: string) {
    requests.current.get(id)?.controller.abort();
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
    for (const turn of [...requests.current.values()]) {
      interrupt(turn,'模型设置已更改。可以使用当前模型继续任务。');
    }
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
      <NavigationContainer ref={nav} onReady={()=>setNavReady(true)} theme={navigationTheme} documentTitle={{ enabled: false }}>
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
                nextReminder={reminderError ? undefined : nextReminder}
                onOpenReminders={()=>{void refreshReminders(); go('Reminders');}}
                working={!!active && requests.current.has(active)}
                actionBusy={locked.current}
                renderTurnControls={(message) => chat && message.task ? <TurnControls task={message.task}
                  decide={decision => decidePhone(chat.id, message, decision)}
                  settings={() => { if (message.task?.pending?.kind === 'permission' && message.task.pending.backend === 'adb') {go('PhoneControl'); return;}
                    void deviceControl?.openAccessibilitySettings().catch(() => setError('请在安卓无障碍设置中开启 Ada 服务。')); }}
                  resume={() => resumeTask(chat.id, message)} /> : null}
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
          <Stack.Screen name="PhoneControl">
            {() => <PhoneControlSettings backend={phoneBackend} onChange={changeBackend} />}
          </Stack.Screen>
          <Stack.Screen name="Reminders">
            {()=><RemindersScreen records={reminders} error={reminderError} retry={()=>void refreshReminders()}
              chatExists={id=>chats.some(c=>c.id===id)} onOpenChat={openChat}/>}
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
            <Drawer.Item label="我的提醒" accessibilityLabel="我的提醒" icon={materialIcon('notifications-none')}
              onPress={()=>{void refreshReminders(); go('Reminders');}} />
            <Drawer.Item label="手机操控设置" accessibilityLabel="手机操控设置" icon={materialIcon('phonelink-setup')}
              onPress={() => go('PhoneControl')} />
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
