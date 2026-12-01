import React, { useEffect, useRef, useState } from 'react';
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
  ActivityIndicator,
  Button,
  Dialog,
  Drawer,
  IconButton,
  Portal,
  Text,
  TouchableRipple,
} from 'react-native-paper';
import { describeAction } from './actions';
import type { AgentAction } from './engine';
import type { ActionStatus, Conversation, StoredMessage } from './storage';
import { colors as c, materialIcon, type Glyph } from './theme';

type ToolStyle = { label: string; glyph: Glyph; color: string; container: string };

const phoneTools: Record<AgentAction['type'], ToolStyle> = {
  settings: { label: '系统设置', glyph: 'settings', color: c.blue, container: '#DAE9FF' },
  calendar: { label: '日历', glyph: 'event', color: '#146C2E', container: '#D9F2DF' },
  maps: { label: '地图', glyph: 'place', color: '#B3261E', container: '#FCE4E1' },
  search: { label: '搜索', glyph: 'search', color: '#825900', container: '#FFF0C7' },
  dial: { label: '拨号盘', glyph: 'phone', color: '#146C2E', container: '#D9F2DF' },
  device: { label: '手机操控', glyph: 'touch-app', color: c.blue, container: '#DAE9FF' },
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

export default function Workbench(p: Props) {
  const { width, height } = useWindowDimensions();
  const compact = height < 640 || width < 345;
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const [toolsVisible, setToolsVisible] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const canSend = p.ready && !p.working;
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
    if (!text || !canSend) return;
    Keyboard.dismiss();
    setDraft('');
    setToolsVisible(false);
    p.onSend(text);
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {p.chat ? (
        <ScrollView
          key={p.chat.id}
          ref={scroll}
          keyboardShouldPersistTaps="handled"
          style={s.scroll}
          onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}
          contentContainerStyle={s.messages}
        >
          {p.chat.messages.map((message) =>
            message.role === 'user' ? (
              <View key={message.id} style={s.userBubble}>
                <Text selectable style={s.chatText}>
                  {message.text}
                </Text>
              </View>
            ) : (
              <View key={message.id} style={s.reply}>
                <View style={[s.row, { alignItems: 'flex-start', gap: 10 }]}>
                  <MaterialIcons
                    name="auto-awesome"
                    size={24}
                    color="#4285F4"
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  />
                  <Text selectable style={[s.chatText, { flex: 1 }]}>
                    {message.text}
                  </Text>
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
              </View>
            ),
          )}
          {p.working && (
            <View style={[s.row, { gap: 10 }]} accessibilityLiveRegion="polite">
              <ActivityIndicator size={21} color={c.blue} />
              <Text style={s.status}>正在思考…</Text>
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
          <Text style={[s.hello, { fontSize: compact ? 18 : 20 }]}>你好</Text>
          <Text
            accessibilityRole="header"
            style={[s.headline, { fontSize: compact ? 28 : 32, lineHeight: compact ? 39 : 45 }]}
          >
            今天想从哪里开始？
          </Text>
          <View style={[s.suggestions, { marginTop: compact ? 17 : 23 }]}>
            {shortcuts.filter((tool) => tool.home).map((tool) => (
              <TouchableRipple
                key={tool.label}
                accessibilityRole="button"
                accessibilityLabel={tool.label}
                disabled={!canSend}
                onPress={() => send(tool.prompt)}
                rippleColor="#DFE8FA"
                style={[s.pill, tool.glyph === 'calculate' && { backgroundColor: c.lightBlue }]}
              >
                <View style={[s.row, { gap: 8 }]}>
                  <MaterialIcons name={tool.glyph} color={tool.color} size={19} />
                  <Text style={s.pillText}>{tool.label}</Text>
                </View>
              </TouchableRipple>
            ))}
            <TouchableRipple
              accessibilityRole="button"
              accessibilityLabel="手机操控"
              disabled={!p.ready}
              onPress={p.onDevice}
              rippleColor="#CCE0FD"
              style={s.pill}
            >
              <View style={[s.row, { gap: 8 }]}>
                <MaterialIcons name="touch-app" color={c.blue} size={19} />
                <Text style={s.pillText}>手机操控</Text>
              </View>
            </TouchableRipple>
          </View>
        </ScrollView>
      )}
      <View style={s.composeArea}>
        <View style={[s.composer, focused && { borderColor: '#A8C7FA' }]}>
          <TextInput
            accessibilityLabel="输入指令"
            value={draft}
            onChangeText={setDraft}
            editable={p.ready}
            maxLength={4000}
            placeholder="问问 Ada"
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
          <View style={[s.row, { paddingHorizontal: 3 }]}>
            <IconButton
              icon={materialIcon('add')}
              size={24}
              iconColor={c.body}
              accessibilityLabel="选择聊天工具"
              disabled={!canSend}
              onPress={() => {
                Keyboard.dismiss();
                setToolsVisible(true);
              }}
            />
            <View style={{ flex: 1 }} />
            <TouchableRipple
              accessibilityRole="button"
              accessibilityLabel={'选择模型，当前为' + modelName}
              style={s.mode}
              disabled={!p.ready}
              onPress={() => {
                Keyboard.dismiss();
                p.onSettings();
              }}
            >
              <View style={[s.row, { gap: 4 }]}>
                <Text numberOfLines={1} style={[s.status, { flexShrink: 1 }]}>
                  {modelName}
                </Text>
                <MaterialIcons name="arrow-drop-down" size={16} color={c.body} />
              </View>
            </TouchableRipple>
            {p.working ? (
              <IconButton
                icon={materialIcon('stop')}
                accessibilityLabel="停止生成"
                size={21}
                iconColor={c.white}
                containerColor={c.blue}
                style={s.sendButton}
                onPress={p.onStop}
              />
            ) : (
              <IconButton
                icon={materialIcon('arrow-upward')}
                accessibilityLabel="发送指令"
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
          <Dialog.Title>选择聊天工具</Dialog.Title>
          <Dialog.ScrollArea style={s.dialogScroll}>
            <ScrollView keyboardShouldPersistTaps="handled">
              <Drawer.Item
                label="手机操控"
                accessibilityLabel="手机操控"
                icon={materialIcon('touch-app')}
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
                  disabled={!canSend}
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
  hello: { color: c.body, lineHeight: 29, fontWeight: '400' },
  headline: { color: c.ink, fontWeight: '400', letterSpacing: -0.6 },
  suggestions: { gap: 8, alignItems: 'flex-start' },
  pill: {
    borderRadius: 28,
    paddingHorizontal: 15,
    minHeight: 47,
    justifyContent: 'center',
    backgroundColor: c.white,
  },
  pillText: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: c.body },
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
  mode: {
    maxWidth: '60%',
    flexShrink: 1,
    borderColor: c.line,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  sendButton: { width: 42, height: 42, borderRadius: 21, margin: 2, marginLeft: 7 },
  dialog: { maxWidth: 380, maxHeight: '84%', width: '88%', alignSelf: 'center', marginHorizontal: 0 },
  dialogScroll: { paddingHorizontal: 8, paddingBottom: 6, borderTopWidth: 0, borderBottomWidth: 0 },
});
