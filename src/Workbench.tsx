import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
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
import { getAgent, getSkill, type AgentId, type AgentProfile, type SkillDefinition } from './agentSkills';
import { Arrival, RoleFadeThrough, SkillSlot, ThinkingDots, useReducedMotion } from './motion';
import type { AgentAction } from './engine';
import type { ActionStatus, Conversation, StoredMessage } from './storage';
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

type Shortcut = { glyph: Glyph; label: string; prompt: string; color: string; home?: boolean };
const shortcuts: Shortcut[] = [
  { glyph: 'calculate', label: '算一笔折扣', prompt: '计算 128 × 0.8', color: c.blue, home: true },
  { glyph: 'event', label: '安排日程', prompt: '明天下午三点提醒我参加读书会', color: phoneTools.calendar.color, home: true },
  { glyph: 'place', label: '找附近地点', prompt: '查找附近的咖啡馆', color: phoneTools.maps.color, home: true },
  { glyph: 'search', label: '搜索网页', prompt: '搜索今天的科技新闻', color: phoneTools.search.color, home: true },
  { glyph: 'schedule', label: '查看当前时间', prompt: '现在几点了？', color: c.blue },
  { glyph: 'wifi', label: '打开 Wi-Fi 设置', prompt: '帮我打开 Wi-Fi 设置', color: c.blue },
];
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
  onSend: (text: string) => void;
  onStop: () => void;
  onConfirm: (message: StoredMessage) => void;
  onCancel: (message: StoredMessage) => void;
  onSettings: () => void;
  onDevice: () => void;
  onPhoneGoal: () => void;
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
  ada: { ink: '#1959A8', tint: '#DFEBFC', headline: '今天想从哪里开始？' },
  planner: { ink: '#236453', tint: '#DDF1E9', headline: '今天要安排些什么？' },
  writer: { ink: '#654187', tint: '#F0E6FA', headline: '今天想写点什么？' },
};
const customStyle = { ink: '#705029', tint: '#F8ECD9', headline: '今天想一起完成什么？' };
function styleFor(id: AgentId) {
  return id === 'ada' || id === 'planner' || id === 'writer' ? personaStyle[id] : customStyle;
}
function StudioGlyph({ name, size, color }: { name: string; size: number; color: string }) {
  const glyph = Object.prototype.hasOwnProperty.call(MaterialIcons.glyphMap, name)
    ? name as Glyph : 'auto-awesome';
  return <MaterialIcons name={glyph} size={size} color={color} accessibilityElementsHidden importantForAccessibility="no" />;
}
function Suggestion({ label, icon, onPress, disabled }: {
  label: string; icon: React.ReactNode; onPress: () => void; disabled: boolean;
}) {
  return (
    <TouchableRipple style={s.pill} accessibilityRole="button" accessibilityLabel={label}
      disabled={disabled} onPress={onPress} rippleColor="#E0E9F8">
      <View style={s.suggestionBody}>{icon}<Text style={s.pillText}>{label}</Text></View>
    </TouchableRipple>
  );
}

export default function Workbench(p: Props) {
  const { width, height, fontScale } = useWindowDimensions();
  const compact = height < 640 || width < 345;
  const [draft, setDraft] = useState('');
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
  const showModelName = width >= 485 || (width >= 370 && fontScale <= 1.1 && p.agent.name.length <= 5);
  const suggestions = p.agentId === 'ada' ? shortcuts.filter(tool => tool.home)
    : p.agentId === 'planner' ? shortcuts.filter(tool => tool.glyph === 'event' || tool.glyph === 'schedule') : [];
  const skillSuggestions = p.agent.skillIds.map(id => getSkill(id)).filter((skill): skill is SkillDefinition => !!skill);
  const canSend = p.ready && !p.working;
  const needsModel = p.skill?.kind === 'model' && !p.hasModel;
  const hasSendableDraft = canSend && draft.trim().length > 0;
  const modelName = p.modelName;

  useEffect(() => {
    setDraft('');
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
    if (needsModel) {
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
                    <Text selectable style={s.chatText}>{message.text}</Text>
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
          {p.working && (
            <View style={[s.row, { gap: 10 }]} accessibilityLiveRegion="polite">
              <ThinkingDots reduced={reduced} color={persona.ink} />
              <Text style={s.status}>{p.agent.name} 正在处理…</Text>
            </View>
          )}
        </ScrollView>
      ) : (
        <ScrollView
          keyboardShouldPersistTaps="handled"
          style={s.scroll}
          contentContainerStyle={[
            s.welcome,
            { paddingTop: compact ? 22 : Math.min(90, height * 0.09) },
          ]}
        >
          <View style={s.welcomeBody}>
            <RoleFadeThrough identity={p.agentId} reduced={reduced} play={animateAgent}>
              <Text style={[s.hello, { color: persona.ink }]}>{p.agentId === 'ada' ? '你好' : p.agent.name}</Text>
              <Text accessibilityRole="header" style={[s.headline, { fontSize: compact ? 28 : 32, lineHeight: compact ? 38 : 44 }]}>
                {persona.headline}
              </Text>
            </RoleFadeThrough>
            <TouchableRipple accessibilityRole="button" accessibilityLabel="操控手机"
              accessibilityHint="选择应用，告诉 Ada 你想完成什么。" disabled={!p.ready}
              rippleColor="#C4D9F8" onPress={openPhoneGoal} style={s.phoneGoal}>
              <View style={s.phoneGoalRow}>
                <View style={s.phoneDisc}><MaterialIcons name="touch-app" size={23} color="#17579F" accessible={false} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.phoneTitle}>操控手机</Text>
                  <Text style={s.phoneDetail}>选择应用，告诉 Ada 你想完成什么。</Text>
                </View>
                <MaterialIcons name="arrow-forward" size={21} color="#17579F" accessible={false} />
              </View>
            </TouchableRipple>
            <Arrival key={p.agentId} kind="suggestions" reduced={reduced} play={animateAgent}
              style={s.suggestions}>
              {skillSuggestions.slice(0, p.agentId === 'ada' ? 1 : 3).map(skill => (
                <Suggestion key={skill.id} label={skill.name} disabled={!canSend}
                  icon={<StudioGlyph name={skill.icon} color={persona.ink} size={21} />}
                  onPress={() => { Keyboard.dismiss(); p.onSelectSkill(skill); }} />
              ))}
              {!p.skill && suggestions.map(tool => (
                <Suggestion key={tool.label} label={tool.label} disabled={!canSend || !!draft.trim()}
                  icon={<MaterialIcons name={tool.glyph} color={tool.color} size={21} />}
                  onPress={() => send(tool.prompt)} />
              ))}
            </Arrival>
          </View>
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
              : '问问' + (p.agentId === 'ada' ? ' Ada' : p.agent.name)}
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
            <TouchableRipple accessibilityRole="button" accessibilityLabel={'切换对话角色，当前为' + p.agent.name}
              disabled={!canSend} onPress={() => { Keyboard.dismiss(); p.onOpenAgents(); }}
              rippleColor="#D4E2F6" style={[s.agentPill, { width: width < 350 ? 107 : 128 }]}>
              <RoleFadeThrough identity={p.agentId} play={animateAgent} reduced={reduced}>
                <View style={[s.agentInner, { backgroundColor: persona.tint }]}>
                  <StudioGlyph name={p.agent.icon} color={persona.ink} size={17} />
                  <Text numberOfLines={1} style={[s.controlText, { color: persona.ink }]}>{p.agent.name}</Text>
                  {width >= 350 && <MaterialIcons name="arrow-drop-down" size={16} color={persona.ink} />}
                </View>
              </RoleFadeThrough>
            </TouchableRipple>
            <TouchableRipple accessibilityRole="button" accessibilityLabel="选择技能" disabled={!canSend}
              onPress={() => { Keyboard.dismiss(); p.onOpenSkills(); }} style={s.skillsButton}>
              <View style={[s.row, { gap: 4 }]}>
                <MaterialIcons name="auto-awesome-motion" color={c.body} size={17} />
                <Text style={s.controlText}>技能</Text>
              </View>
            </TouchableRipple>
            <IconButton icon={materialIcon('add')} size={20} iconColor={c.body} accessibilityLabel="选择聊天工具"
              style={s.toolButton} disabled={!canSend}
              onPress={() => { Keyboard.dismiss(); setToolsVisible(true); }} />
            <View style={s.toolbarSpace} />
            {!needsModel && <TouchableRipple accessibilityRole="button" accessibilityLabel={'选择模型，当前为' + modelName}
              style={[s.mode, !showModelName && s.modeIcon]} disabled={!p.ready}
              onPress={() => { Keyboard.dismiss(); p.onSettings(); }}>
              <View style={[s.row, { gap: 2 }]}>
                {showModelName ? <>
                  <Text numberOfLines={1} style={[s.modelLabel, { flexShrink: 1 }]}>{modelName}</Text>
                  <MaterialIcons name="arrow-drop-down" size={14} color={c.body} />
                </> : <MaterialIcons name="tune" size={19} color={c.body} />}
              </View>
            </TouchableRipple>}
            {needsModel && !p.working ? (
              <Button mode="contained" compact accessibilityLabel="选择模型以使用技能" disabled={!p.ready}
                onPress={() => { Keyboard.dismiss(); p.onSettings(); }}>选择模型</Button>
            ) : (
              <IconButton
                animated={!reduced}
                icon={p.working ? stopIcon : sendIcon}
                accessibilityLabel={p.working ? '停止生成' : '发送指令'}
                size={21}
                disabled={!p.working && !hasSendableDraft}
                iconColor={c.white}
                containerColor={p.working || hasSendableDraft ? c.blue : '#E0E9F7'}
                theme={{ colors: { surfaceDisabled: '#D6E5FC', onSurfaceDisabled: '#577396' } }}
                style={s.sendButton}
                onPress={p.working ? p.onStop : () => send(draft)}
              />
            )}
          </View>
        </View>
      </View>
      <Portal>
        <Dialog visible={toolsVisible} onDismiss={() => setToolsVisible(false)} style={s.dialog}>
          <Dialog.Title>选择聊天工具</Dialog.Title>
          <Dialog.ScrollArea style={s.dialogScroll}>
            <ScrollView keyboardShouldPersistTaps="handled">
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
              {shortcuts.map((tool) => (
                <Drawer.Item
                  key={tool.label}
                  label={tool.label}
                  accessibilityLabel={tool.label}
                  icon={materialIcon(tool.glyph)}
                  disabled={!canSend || !!p.skill || !!draft.trim()}
                  onPress={() => send(tool.prompt)}
                />
              ))}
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
    alignItems: 'flex-start',
    paddingHorizontal: 21,
    paddingBottom: 24,
  },
  welcomeBody: { alignSelf: 'stretch' },
  hello: { fontSize: 16, lineHeight: 26, fontWeight: '500', marginBottom: 3 },
  headline: { color: c.ink, fontWeight: '400', letterSpacing: -0.6 },
  phoneGoal: {
    width: '100%', maxWidth: 460, alignSelf: 'flex-start', marginTop: 20, marginBottom: 12, borderRadius: 20,
    backgroundColor: '#DCEAFE', paddingVertical: 17, paddingHorizontal: 15,
  },
  phoneGoalRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  phoneDisc: { width: 41, height: 41, alignItems: 'center', justifyContent: 'center', borderRadius: 15, backgroundColor: '#F1F6FF' },
  phoneTitle: { fontSize: 18, fontWeight: '600', lineHeight: 25, color: '#13365C' },
  phoneDetail: { fontSize: 13, lineHeight: 19, color: '#365575', marginTop: 2 },
  suggestions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, maxWidth: 460 },
  pill: {
    borderRadius: 18, paddingHorizontal: 13, minHeight: 50, justifyContent: 'center',
    backgroundColor: c.white, maxWidth: '100%',
  },
  suggestionBody: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  pillText: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: c.body, flexShrink: 1 },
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
    paddingTop: 9,
  },
  composer: {
    paddingHorizontal: 9,
    paddingTop: 6,
    paddingBottom: 13,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    backgroundColor: c.white,
    borderWidth: 1,
    borderColor: '#E0E5EB',
    elevation: 3,
    shadowColor: '#4D5A69',
    shadowOpacity: 0.09,
    shadowOffset: { width: 0, height: -2 },
    shadowRadius: 7,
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
  agentPill: { borderRadius: 24, maxWidth: '43%', overflow: 'hidden', backgroundColor: '#EDF2F8' },
  agentInner: { minHeight: 39, paddingHorizontal: 7, flexDirection: 'row', gap: 4, alignItems: 'center', justifyContent: 'center' },
  controlText: { fontSize: 13, fontWeight: '500', color: c.body, flexShrink: 1 },
  skillsButton: { borderRadius: 20, paddingHorizontal: 7, justifyContent: 'center', minHeight: 40 },
  toolButton: { margin: 0, width: 35, height: 40 },
  mode: { borderRadius: 18, minHeight: 38, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 5, maxWidth: '26%' },
  modeIcon: { width: 36, paddingHorizontal: 0 },
  modelLabel: { fontSize: 12, color: c.muted },
  sendButton: { width: 42, height: 42, borderRadius: 21, margin: 0, marginLeft: 2 },
  dialog: { maxWidth: 380, maxHeight: '84%', width: '88%', alignSelf: 'center', marginHorizontal: 0 },
  dialogScroll: { paddingHorizontal: 8, paddingBottom: 6, borderTopWidth: 0, borderBottomWidth: 0 },
});
