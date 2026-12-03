import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {
  Button,
  Dialog,
  Drawer,
  IconButton,
  Portal,
  Text,
  TouchableRipple,
} from 'react-native-paper';
import { describeAction } from './actions';
import { getAgent, type AgentId, type AgentProfile, type SkillDefinition } from './agentSkills';
import { Arrival, RoleFadeThrough, SkillSlot, ThinkingDots, useReducedMotion } from './motion';
import type { ReminderRecord } from './secretaryReminders';
import { reminderDate } from './RemindersScreen';
import type { AgentAction } from './engine';
import type { ActionStatus, Conversation, StoredMessage } from './storage';
import type { ChatDraft } from './chatTaskTypes';
import { colors as c, materialIcon, type Glyph } from './theme';

// Keep these references stable so Paper's icon transition only runs on a real change.
const sendIcon = materialIcon('arrow-upward');
const stopIcon = materialIcon('stop');

type ToolStyle = { label: string; glyph: Glyph; color: string; container: string };

const phoneTools: Record<AgentAction['type'], ToolStyle> = {
  settings: { label: '系统设置', glyph: 'settings', color: c.blue, container: '#DAE9FF' },
  calendar: { label: '日历', glyph: 'event', color: '#146C2E', container: '#D9F2DF' },
  maps: { label: '地图', glyph: 'place', color: '#B3261E', container: '#FCE4E1' },
  search: { label: '搜索', glyph: 'search', color: '#825900', container: '#FFF0C7' },
  dial: { label: '拨号盘', glyph: 'phone', color: '#146C2E', container: '#D9F2DF' },
  device: { label: '逐步操控', glyph: 'touch-app', color: c.blue, container: '#DAE9FF' },
};

const statusLabels: Record<Exclude<ActionStatus, 'pending'>, string> = {
  opened: '已打开', started: '任务已启动', cancelled: '已取消',
  saved: '已保存到日历', saveUnconfirmed: '保存结果待核对', draftOpened: '已打开日历草稿',
  previewed: '已在聊天内预览', externalOpened: '已在外部打开', previewedAndExternal: '已预览并在外部打开',
};

type Props = {
  chat?: Conversation;
  modelName: string;
  hasModel: boolean;
  agent: AgentProfile;
  agentId: AgentId;
  skill: SkillDefinition | null;
  onOpenAgents: () => void;
  onOpenSkills: () => void;
  onClearSkill: () => void;
  onSelectSkill: (skill: SkillDefinition) => void;
  working: boolean;
  actionBusy: ReadonlySet<string>;
  newVersion: number;
  ready: boolean;
  nextReminder?: ReminderRecord;
  onOpenReminders: () => void;
  onSend: (text: string) => void;
  onStop: () => void;
  onConfirm: (message: StoredMessage) => void;
  onCancel: (message: StoredMessage) => void;
  onSettings: () => void;
  onDevice: () => void;
  onPhoneGoal: () => void;
  renderTurnControls?: (message: StoredMessage) => React.ReactNode;
};

function ActionCard({
  message,
  busy,
  onConfirm,
  onCancel,
}: {
  message: StoredMessage;
  busy: boolean;
  onConfirm: Props['onConfirm'];
  onCancel: Props['onCancel'];
}) {
  if (!message.action) return null;
  const action = message.action;
  const tool = phoneTools[action.type];
  const info = describeAction(action);
  const glyph = action.type === 'settings' && action.screen === 'wifi' ? 'wifi' : tool.glyph;
  const isWebAction = action.type === 'maps' || action.type === 'search';
  const confirmLabel = isWebAction ? '聊天内预览' : action.type === 'calendar' ? '查看日程' :
    action.type === 'device' ? '查看并确认' : '确认打开';
  const status = message.actionStatus ?? 'cancelled';
  return (
    <View style={s.actionCard}>
      <View style={[s.row, { gap: 10 }]}>
        <View style={[s.toolDisc, { backgroundColor: tool.container }]}>
          <MaterialIcons name={glyph} size={23} color={tool.color} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.toolLabel}>{tool.label}</Text>
          <Text style={s.toolTitle}>{info.title}</Text>
        </View>
      </View>
      <Text selectable style={s.detail}>
        {info.detail}
      </Text>
      {status === 'saveUnconfirmed' && <Text style={s.detail}>请先到日历中核对这项日程，以免重复添加。</Text>}
      {status === 'pending' ? (
        <View style={s.cardActions}>
          <Button disabled={busy} accessibilityLabel="取消" onPress={() => onCancel(message)}>
            取消
          </Button>
          <Button
            mode="contained"
            loading={busy}
            disabled={busy}
            accessibilityLabel={confirmLabel}
            onPress={() => onConfirm(message)}
          >
            {confirmLabel}
          </Button>
        </View>
      ) : (
        <View style={[s.row, { gap: 7 }]}>
          <MaterialIcons
            name={status === 'cancelled' ? 'close' : status === 'saveUnconfirmed' ? 'info-outline' : 'check-circle-outline'}
            size={17}
            color={c.muted}
          />
          <Text style={s.status}>{statusLabels[status]}</Text>
          {isWebAction && status !== 'cancelled' && (
            <Button compact disabled={busy} accessibilityLabel="再次预览" onPress={() => onConfirm(message)}>再次预览</Button>
          )}
        </View>
      )}
    </View>
  );
}

const personaStyle = {
  ada: { ink: '#1959A8', tint: '#DFEBFC', headline: '想让我做什么？' },
  planner: { ink: '#236453', tint: '#DDF1E9', headline: '今天要安排些什么？' },
  writer: { ink: '#654187', tint: '#F0E6FA', headline: '今天想写点什么？' },
};
const customStyle = { ink: '#705029', tint: '#F8ECD9', headline: '想一起完成什么？' };
function styleFor(id: AgentId) {
  return id === 'ada' || id === 'planner' || id === 'writer' ? personaStyle[id] : customStyle;
}

function StudioGlyph({ name, size, color }: { name: string; size: number; color: string }) {
  const glyph = Object.prototype.hasOwnProperty.call(MaterialIcons.glyphMap, name)
    ? name as Glyph : 'auto-awesome';
  return <MaterialIcons name={glyph} size={size} color={color} accessibilityElementsHidden importantForAccessibility="no" />;
}
function TaskActivity({ task, reduced, onExpand }: { task: NonNullable<StoredMessage['task']>; reduced: boolean; onExpand: () => void }) {
  const [expanded, setExpanded] = useState(false);
  if (!task.steps.length) return null;
  const latest = task.steps[task.steps.length - 1];
  const live = task.status === 'running';
  const statusIcon: Glyph = task.status === 'failed' ? 'error-outline' :
    task.status === 'interrupted' || task.status === 'stopped' ? 'pause-circle-outline' :
    task.status === 'awaiting' ? 'schedule' : 'check-circle-outline';
  const title = live ? latest.name : task.steps.length === 1 ? latest.name : task.steps.length + ' 步操作';

  return <View style={s.activity}>
    <TouchableRipple accessibilityRole="button" accessibilityLabel={(expanded ? '收起' : '展开') + '执行记录，' + title}
      accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => {
        if (!expanded) onExpand();
        setExpanded(!expanded);
      }} style={s.activityButton}>
      <View style={s.activityHeader}>
        {live ? <ThinkingDots reduced={reduced} color={c.blue} /> :
          <MaterialIcons name={statusIcon} size={16} color={c.muted} accessible={false} />}
        <Text numberOfLines={2} style={[s.activityTitle, live && { color: c.blue }]}>{title}</Text>
        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={18} color={c.muted} accessible={false} />
      </View>
    </TouchableRipple>
    {live && !expanded && latest.summary ? <Text accessibilityLiveRegion="polite" numberOfLines={2}
      style={s.liveDetail}>{latest.summary}</Text> : null}
    {expanded && <View style={s.activityList}>
      {task.steps.map(step => <View key={step.id} style={s.activityLine}>
        <MaterialIcons name={step.status === 'completed' ? 'check' : step.status === 'failed' ? 'error-outline' :
          step.status === 'interrupted' ? 'pause' : 'schedule'} size={15} color={step.status === 'running' ? c.blue : c.muted} accessible={false} />
        <View style={{ flex: 1 }}>
          <Text style={s.stepName}>{step.name}</Text>
          {!!step.summary && <Text selectable style={s.stepDetail}>{step.summary}</Text>}
        </View>
      </View>)}
    </View>}
  </View>;
}

function DraftCard({ draft, onExpand }: { draft: ChatDraft; onExpand: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [shareError, setShareError] = useState(false);
  async function share() {
    setShareError(false);
    try {
      await Share.share({ title: draft.title, message: draft.title + '\n\n' + draft.body },
        { dialogTitle: '分享工作稿', subject: draft.title });
    } catch { setShareError(true); }
  }
  return <View style={s.draftCard}>
    <TouchableRipple accessibilityRole="button" accessibilityLabel={(expanded ? '收起工作稿，' : '展开工作稿，') + draft.title + '，第 ' + draft.revision + ' 版'}
      accessibilityState={{ expanded }} aria-expanded={expanded} onPress={() => {
        if (!expanded) onExpand();
        setExpanded(!expanded);
      }} style={s.draftToggle}>
      <View style={s.draftHeader}>
        <MaterialIcons name="description" color={c.blue} size={23} accessible={false} />
        <View style={{ flex: 1 }}>
          <Text style={s.draftCaption}>工作稿 · 第 {draft.revision} 版</Text>
          <Text numberOfLines={expanded ? undefined : 2} style={s.draftTitle}>{draft.title}</Text>
        </View>
        <MaterialIcons name={expanded ? 'expand-less' : 'expand-more'} size={20} color={c.muted} accessible={false} />
      </View>
    </TouchableRipple>
    {expanded && <View style={s.draftContent}>
      <Text selectable style={s.chatText}>{draft.body}</Text>
      {Platform.OS !== 'web' && <Button compact icon={materialIcon('share')} style={{ alignSelf: 'flex-start' }}
        accessibilityLabel="分享工作稿" onPress={share}>分享</Button>}
      {shareError && <Text style={s.stepDetail} accessibilityLiveRegion="polite">分享未打开，可以长按正文复制。</Text>}
    </View>}
  </View>;
}

export default function Workbench(p: Props) {
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 640 || width < 345;
  const draftKey = p.chat?.id ?? 'new:' + p.newVersion;
  const drafts = useRef(new Map<string, string>());
  const [, refreshDraft] = useState(0);
  const draft = drafts.current.get(draftKey) ?? '';
  function setDraft(value: string) {
    if (value) drafts.current.set(draftKey, value);
    else drafts.current.delete(draftKey);
    refreshDraft(version => version + 1);
  }
  const [focused, setFocused] = useState(false);
  const [toolsVisible, setToolsVisible] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const reduced = useReducedMotion();
  const submittedNewThread = useRef(false);
  const nearBottom = useRef(true);
  const count = p.chat?.messages.length ?? 0;
  const previous = useRef({ id: p.chat?.id, count, agent: p.agentId });
  const sameThread = previous.current.id === p.chat?.id;
  const animateAgent = sameThread && previous.current.agent !== p.agentId;
  const firstNew = sameThread ? previous.current.count
    : submittedNewThread.current && !previous.current.id ? 0 : count;
  useLayoutEffect(() => {
    if (previous.current.id !== p.chat?.id) nearBottom.current = true;
    previous.current = { id: p.chat?.id, count, agent: p.agentId };
    submittedNewThread.current = false;
  }, [p.chat?.id, count, p.agentId]);
  const persona = styleFor(p.agentId);
  const showModelName = width >= 335 && fontScale <= 1.5;
  const canSend = p.ready;
  const canConfigure = p.ready && !p.working;
  const needsModel = p.skill?.kind === 'model' && !p.hasModel;
  const hasSendableDraft = canSend && draft.trim().length > 0;
  const modelName = p.modelName;

  useEffect(() => {
    setToolsVisible(false);
  }, [p.newVersion, p.chat?.id]);

  useEffect(() => {
    if (!toolsVisible || Platform.OS !== 'web') return;
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setToolsVisible(false);
    };
    window.addEventListener('keydown', dismissOnEscape);
    return () => window.removeEventListener('keydown', dismissOnEscape);
  }, [toolsVisible]);

  function send(value: string) {
    const text = value.trim();
    if (!canSend) return;
    if (needsModel && !p.working) {
      Keyboard.dismiss();
      p.onSettings();
      return;
    }
    if (!text) return;
    submittedNewThread.current = !p.chat;
    nearBottom.current = true;
    Keyboard.dismiss();
    setDraft('');
    setToolsVisible(false);
    p.onSend(text);
  }

  function openPhoneGoal() {
    Keyboard.dismiss();
    setToolsVisible(false);
    p.onPhoneGoal();
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {p.chat ? (
        <ScrollView
          key={p.chat.id}
          ref={scroll}
          keyboardShouldPersistTaps="handled"
          style={s.scroll}
          onScroll={({ nativeEvent: { layoutMeasurement, contentOffset, contentSize } }) => {
            nearBottom.current = contentSize.height - layoutMeasurement.height - contentOffset.y < 70;
          }}
          scrollEventThrottle={64}
          onContentSizeChange={() => {
            if (nearBottom.current) scroll.current?.scrollToEnd({ animated: false });
          }}
          contentContainerStyle={s.messages}
        >
          {p.chat.messages.map((message, index) =>
            message.role === 'user' ? (
              <Arrival key={message.id} kind="sent" style={s.userBubble} play={index >= firstNew} reduced={reduced}>
                <Text selectable style={s.chatText}>
                  {message.text}
                </Text>
              </Arrival>
            ) : (
              <Arrival key={message.id} kind="reply" style={s.reply} play={index >= firstNew} reduced={reduced}>
                <View style={[s.row, { alignItems: 'flex-start', gap: 10 }]}>
                  <StudioGlyph name={message.agentId?.startsWith('custom-agent-') ? 'person-outline' : getAgent(message.agentId).icon} size={22} color={styleFor(message.agentId ?? 'ada').ink} />
                  <View style={{ flex: 1, gap: 3 }}>
                    {(message.skillName || (message.agentId && message.agentId !== 'ada')) && (
                      <Text style={s.byline}>
                        {[message.agentId && message.agentId !== 'ada' ? message.agentName || getAgent(message.agentId).name : '', message.skillName].filter(Boolean).join(' · ')}
                      </Text>
                    )}
                    {message.task && <TaskActivity task={message.task} reduced={reduced} onExpand={() => { nearBottom.current = false; }} />}
                    {!!message.text && <Text selectable style={s.chatText}>{message.text}</Text>}
                    {p.renderTurnControls?.(message)}
                  </View>
                </View>
                {message.subscriptionError && (
                  <Button compact style={{ alignSelf: 'flex-start' }}
                    onPress={() => Linking.openURL('https://chatgpt.com/settings/usage').catch(() => p.onSettings())}>
                    管理 ChatGPT 用量
                  </Button>
                )}
                {message.action && (
                  <ActionCard
                    message={message}
                    busy={p.actionBusy.has(message.id)}
                    onConfirm={p.onConfirm}
                    onCancel={p.onCancel}
                  />
                )}
              </Arrival>
            ),
          )}
          {p.working && !p.chat.messages.some(m => m.task?.status === 'running' && m.task.steps.length > 0) && (
            <View style={[s.row, { gap: 10 }]} accessibilityLiveRegion="polite">
              <ThinkingDots reduced={reduced} color={persona.ink} />
              <Text style={s.status}>{p.agent.name} 正在处理…</Text>
            </View>
          )}
          {p.chat.workspace?.draft && <DraftCard key={p.chat.id} draft={p.chat.workspace.draft}
            onExpand={() => { nearBottom.current = false; }} />}
        </ScrollView>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={s.scroll}
          contentContainerStyle={[s.welcome, { paddingVertical: compact ? 12 : 30 }]}
        >
          <RoleFadeThrough identity={p.agentId} reduced={reduced} play={animateAgent}>
            <View style={s.welcomeBody}>
              <View style={[s.welcomeMark, { backgroundColor: persona.tint }]} accessible={false}>
                <StudioGlyph name={p.agent.icon} size={28} color={persona.ink} />
              </View>
              <Text accessibilityRole="header" style={[s.headline, { fontSize: compact ? 28 : 32,
                lineHeight: compact ? 40 : 44 }]}>{persona.headline}</Text>
            </View>
          </RoleFadeThrough>
          {p.nextReminder && <TouchableRipple accessibilityRole="button" onPress={p.onOpenReminders}
            accessibilityLabel={'查看我的提醒，' + p.nextReminder.title} style={s.upcoming}>
            <View style={s.upcomingRow}>
              <MaterialIcons name="notifications-none" size={22} color={c.blue} accessible={false}/>
              <View style={{flex:1,gap:2}}>
                <Text variant="labelMedium" style={s.status}>{reminderDate(p.nextReminder.dueAt)} 提醒</Text>
                <Text variant="titleMedium" numberOfLines={2}>{p.nextReminder.title}</Text>
              </View>
              <MaterialIcons name="chevron-right" size={20} color={c.muted} accessible={false}/>
            </View>
          </TouchableRipple>}
        </ScrollView>
      )}
      <View style={s.composeArea}>
        <View style={[s.composer, focused && { borderColor: '#A8C7FA' }]}>
          <SkillSlot play={sameThread || submittedNewThread.current} reduced={reduced}>
            {p.skill && <View style={s.skillContext}>
              <View style={s.armed}>
                <StudioGlyph name={p.skill.icon} color={persona.ink} size={17} />
                <Text numberOfLines={1} style={[s.armedName, { color: persona.ink }]}>{p.skill.name}</Text>
                <IconButton accessibilityLabel="取消使用技能" icon={materialIcon('close')} size={16}
                  style={s.clearSkill} onPress={p.onClearSkill} />
              </View>
              {needsModel && <Text style={s.skillHint}>连接模型后即可使用此技能</Text>}
            </View>}
          </SkillSlot>
          <TextInput
            accessibilityLabel="输入指令"
            value={draft}
            onChangeText={setDraft}
            editable={p.ready}
            maxLength={4000}
            placeholder={p.skill ? p.skill.id === 'checklist' ? '输入待办事项，可用换行分隔' : '输入或粘贴要处理的文字'
              : p.working ? '补充要求或调整方向…' : '给 ' + p.agent.name + ' 发消息…'}
            placeholderTextColor={c.muted}
            multiline
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={s.input}
            onKeyPress={(event) => {
              if (Platform.OS !== 'web') return;
              const key = event.nativeEvent as typeof event.nativeEvent & {
                shiftKey?: boolean;
                isComposing?: boolean;
                keyCode?: number;
              };
              if (key.key === 'Enter' && !key.shiftKey && !key.isComposing && key.keyCode !== 229) {
                event.preventDefault();
                send(draft);
              }
            }}
          />
          <View style={s.toolbar}>
            <IconButton icon={materialIcon('add')} size={22} iconColor={c.body} accessibilityLabel="更多聊天选项"
              style={s.toolButton} disabled={!canConfigure}
              onPress={() => { Keyboard.dismiss(); setToolsVisible(true); }} />
            {!needsModel && <TouchableRipple accessibilityRole="button" accessibilityLabel={'选择模型，当前为' + modelName}
              style={s.mode} disabled={!canConfigure} onPress={() => { Keyboard.dismiss(); p.onSettings(); }}>
              <View style={[s.row, { gap: 3 }]}>
                {showModelName ? <>
                  <Text numberOfLines={1} style={s.modelLabel}>{modelName}</Text>
                  <MaterialIcons name="expand-more" size={15} color={c.body} accessible={false} />
                </> : <MaterialIcons name="tune" size={19} color={c.body} accessible={false} />}
              </View>
            </TouchableRipple>}
            {p.agentId !== 'ada' && <TouchableRipple accessibilityRole="button" accessibilityLabel={'切换对话角色，当前为' + p.agent.name}
              disabled={!canConfigure} onPress={() => { Keyboard.dismiss(); p.onOpenAgents(); }} style={s.roleButton}>
              <View style={[s.row, { gap: 4 }]}>
                <StudioGlyph name={p.agent.icon} color={persona.ink} size={16} />
                {width > 390 && <Text numberOfLines={1} style={s.modelLabel}>{p.agent.name}</Text>}
              </View>
            </TouchableRipple>}
            <View style={s.toolbarSpace} />
            {p.working && <IconButton icon={stopIcon} accessibilityLabel="停止执行" size={21} iconColor={c.body}
              containerColor="#EAF0F7" style={s.sendButton} onPress={p.onStop} />}
            {needsModel && !p.working ? (
              <Button mode="contained" compact accessibilityLabel="选择模型以使用技能" disabled={!p.ready}
                onPress={() => { Keyboard.dismiss(); p.onSettings(); }}>选择模型</Button>
            ) : (!p.working || !!draft.trim()) && (
              <IconButton
                animated={!reduced}
                icon={sendIcon}
                accessibilityLabel={p.working ? '发送补充要求' : '发送指令'}
                size={21}
                disabled={!hasSendableDraft}
                iconColor={c.white}
                containerColor={hasSendableDraft ? c.blue : '#E0E9F7'}
                theme={{ colors: { surfaceDisabled: '#D6E5FC', onSurfaceDisabled: '#577396' } }}
                style={s.sendButton}
                onPress={() => send(draft)}
              />
            )}
          </View>
        </View>
      </View>
      <Portal>
        <Dialog visible={toolsVisible} onDismiss={() => setToolsVisible(false)} style={s.dialog}>
          <Dialog.Title>聊天选项</Dialog.Title>
          <Dialog.ScrollArea style={s.dialogScroll}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Drawer.Item label="对话角色" accessibilityLabel={'切换对话角色，当前为' + p.agent.name}
                icon={materialIcon('person-outline')} right={() => <Text style={s.optionValue}>{p.agent.name}</Text>}
                onPress={() => { setToolsVisible(false); p.onOpenAgents(); }} />
              <Drawer.Item label="技能" accessibilityLabel="选择技能" icon={materialIcon('auto-awesome-motion')}
                onPress={() => { setToolsVisible(false); p.onOpenSkills(); }} />
              <Drawer.Item
                label="操控手机"
                accessibilityLabel="操控手机"
                icon={materialIcon('touch-app')}
                onPress={openPhoneGoal}
              />
              <Drawer.Item
                label="逐步操控"
                accessibilityLabel="逐步操控"
                icon={materialIcon('format-list-numbered')}
                onPress={() => {
                  setToolsVisible(false);
                  p.onDevice();
                }}
              />
            </ScrollView>
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button onPress={() => setToolsVisible(false)}>取消</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  screen: { width: '100%', flex: 1, backgroundColor: c.surface },
  scroll: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  welcome: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
  },
  welcomeBody: { alignItems: 'center', gap: 17 },
  upcoming:{alignSelf:'center',width:'100%',maxWidth:390,borderRadius:18,marginTop:28,backgroundColor:c.white,overflow:'hidden'},
  upcomingRow:{flexDirection:'row',alignItems:'center',gap:12,paddingVertical:12,paddingHorizontal:16},
  welcomeMark: { width: 54, height: 54, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headline: { textAlign: 'center', color: c.ink, fontWeight: '400', letterSpacing: -0.6 },
  activity: { alignItems: 'flex-start' },
  activityButton: { maxWidth: '100%', borderRadius: 12 },
  activityHeader: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, paddingHorizontal: 2 },
  activityTitle: { flexShrink: 1, color: c.muted, fontSize: 13, lineHeight: 19, fontWeight: '500' },
  liveDetail: { color: c.muted, fontSize: 13, lineHeight: 19, paddingLeft: 2, marginBottom: 5 },
  activityList: { alignSelf: 'stretch', borderLeftWidth: 2, borderLeftColor: '#CBD9EA',
    paddingLeft: 12, marginLeft: 8, marginBottom: 8, gap: 9 },
  activityLine: { flexDirection: 'row', alignItems: 'flex-start', gap: 7 },
  stepName: { fontSize: 13, lineHeight: 19, color: c.body, fontWeight: '500' },
  stepDetail: { fontSize: 13, lineHeight: 19, color: c.muted },
  draftCard: { backgroundColor: c.white, borderColor: '#D5DCE6', borderWidth: 1,
    borderRadius: 16, marginTop: 1, overflow: 'hidden' },
  draftToggle: { borderRadius: 16 },
  draftHeader: { flexDirection: 'row', gap: 12, alignItems: 'center', paddingVertical: 13, paddingHorizontal: 14 },
  draftCaption: { fontSize: 12, lineHeight: 18, color: c.muted },
  draftTitle: { color: c.ink, fontWeight: '500', fontSize: 16, lineHeight: 24 },
  draftContent: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.line, gap: 10,
    paddingHorizontal: 16, paddingTop: 11, paddingBottom: 13 },
  byline: { color: c.muted, fontSize: 12, lineHeight: 18, fontWeight: '500' },
  messages: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: 20, paddingTop: 24, gap: 21 },
  userBubble: {
    backgroundColor: c.user,
    alignSelf: 'flex-end',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 20,
    maxWidth: '86%',
  },
  chatText: { fontSize: 16, lineHeight: 25, color: c.ink },
  reply: { gap: 10 },
  actionCard: { backgroundColor: c.white, borderRadius: 20, padding: 16, gap: 12, marginLeft: 3 },
  toolDisc: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  toolLabel: { fontSize: 12, color: c.muted },
  toolTitle: { fontSize: 19, lineHeight: 27, color: c.ink, fontWeight: '500' },
  detail: { color: c.body, fontSize: 14, lineHeight: 22 },
  cardActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4 },
  status: { fontSize: 13, color: c.body },
  composeArea: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    backgroundColor: c.surface,
    paddingHorizontal: 12,
    paddingTop: 6,
    paddingBottom: 10,
  },
  composer: {
    paddingHorizontal: 6,
    paddingTop: 3,
    paddingBottom: 5,
    borderRadius: 24,
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: '#D5DCE6',
  },
  input: {
    fontSize: 17,
    lineHeight: 24,
    minHeight: 49,
    maxHeight: 110,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 4,
    color: c.ink,
    textAlignVertical: 'top',
    ...Platform.select({ web: { outlineStyle: 'none' } as object }),
  },
  skillContext: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginLeft: 7, marginTop: 5 },
  skillHint: { fontSize: 12, color: c.muted, flexShrink: 1 },
  armed: { maxWidth: '94%', flexDirection: 'row',
    alignItems: 'center', gap: 6, backgroundColor: '#EDF2FA', borderRadius: 12, paddingLeft: 10 },
  armedName: { flexShrink: 1, fontSize: 13, fontWeight: '500' },
  clearSkill: { margin: 0, width: 34, height: 34 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 2, rowGap: 2, paddingHorizontal: 3 },
  toolbarSpace: { flexGrow: 1 },
  roleButton: { maxWidth: '24%', paddingHorizontal: 4, justifyContent: 'center', minHeight: 42, borderRadius: 14 },
  toolButton: { margin: 0, width: 44, height: 44 },
  mode: { borderRadius: 18, minWidth: 42, minHeight: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6, maxWidth: '36%' },
  modelLabel: { fontSize: 12, color: c.muted, flexShrink: 1 },
  optionValue: { fontSize: 13, color: c.muted, paddingRight: 12 },
  sendButton: { width: 44, height: 44, borderRadius: 22, margin: 0, marginLeft: 3 },
  dialog: { maxWidth: 380, maxHeight: '84%', width: '88%', alignSelf: 'center', marginHorizontal: 0 },
  dialogScroll: { paddingHorizontal: 8, paddingBottom: 6, borderTopWidth: 0, borderBottomWidth: 0 },
});
