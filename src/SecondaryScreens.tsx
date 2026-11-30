import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Keyboard, Platform, ScrollView, StyleSheet, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import {
  Button,
  Chip,
  Divider,
  IconButton,
  Text,
  TextInput,
  TouchableRipple,
} from 'react-native-paper';

import { validateModelConfig, type ModelConfig } from './engine';
import { modelPresets } from './modelDiscovery';
import ModelSelector from './ModelSelector';
import ChatGptSettings, { type ChatGptSubscription } from './ChatGptSettings';
import type { Conversation } from './storage';
import { colors, materialIcon } from './theme';

const outline = '#ADB5BE';
const success = '#146C2E';
const errorInk = '#B3261E';
const errorContainer = '#FCE8E6';
const blankModel: ModelConfig = { baseUrl: '', model: '', apiKey: '' };

function providerOrigin(baseUrl: string): string | null {
  try {
    const url = new URL(baseUrl.trim());
    return url.protocol === 'https:' && url.hostname ? url.origin : null;
  } catch {
    return null;
  }
}

export function SettingsScreen({
  config,
  apiEnabled,
  onSave,
  subscription,
}: {
  config: ModelConfig | null;
  apiEnabled: boolean;
  subscription: ChatGptSubscription;
  onSave: (config: ModelConfig | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState<ModelConfig>(config ?? blankModel);
  const [showKey, setShowKey] = useState(false);
  const [subscriptionBusy, setSubscriptionBusy] = useState(false);
  const currentApi = apiEnabled ? config : null;
  const activePlan = subscription.supported ? subscription.activeModel : null;
  const lastOrigin = useRef(providerOrigin(config?.baseUrl ?? ''));
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    setDraft(config ?? blankModel);
    lastOrigin.current = providerOrigin(config?.baseUrl ?? '');
    setShowKey(false);
  }, [config]);

  function edit(field: 'model' | 'apiKey', value: string) {
    setDraft((previous) => ({ ...previous, [field]: value }));
    setNotice(null);
  }

  function editEndpoint(baseUrl: string) {
    const nextOrigin = providerOrigin(baseUrl);
    // Keep the last valid origin while the user is in the middle of typing a URL.
    const changedProvider = nextOrigin && lastOrigin.current && nextOrigin !== lastOrigin.current;
    if (nextOrigin) lastOrigin.current = nextOrigin;
    setDraft((previous) =>
      changedProvider ? { baseUrl, model: '', apiKey: '' } : { ...previous, baseUrl },
    );
    if (changedProvider) setShowKey(false);
    setNotice(null);
  }

  async function commit(reset: boolean) {
    if (busy || subscriptionBusy) return;
    Keyboard.dismiss();
    setBusy(reset ? 'reset' : 'save');
    setNotice(null);
    try {
      const profile = reset
        ? null
        : {
            baseUrl: draft.baseUrl.trim(),
            model: draft.model.trim(),
            apiKey: draft.apiKey.trim(),
          };
      if (profile) validateModelConfig(profile);
      await onSave(profile);
      setDraft(profile ?? blankModel);
      setShowKey(false);
      setNotice({
        text: reset ? '已移除模型配置，已切换至本地模式。' : '模型配置已保存。',
        error: false,
      });
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : '保存失败，请重试。',
        error: true,
      });
    } finally {
      setBusy(null);
    }
  }

  const inputProps = {
    mode: 'outlined',
    autoCapitalize: 'none',
    autoCorrect: false,
    autoComplete: 'off',
    importantForAutofill: 'no',
    disabled: !!busy || subscriptionBusy,
    textColor: colors.ink,
    activeOutlineColor: colors.blue,
    outlineColor: outline,
    outlineStyle: styles.outline,
    style: styles.input,
  } as const;

  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={styles.settingsBody}
      keyboardShouldPersistTaps="handled"
    >
      <View style={[styles.surface, styles.profile]}>
        <View style={styles.disc}>
          <MaterialIcons
            name={currentApi || activePlan ? 'cloud-done' : 'smartphone'}
            size={23}
            color={colors.blue}
          />
        </View>
        <View style={styles.flex}>
          <Text variant="labelMedium" style={styles.muted}>
            当前模式
          </Text>
          <Text variant="titleLarge" style={styles.mode} numberOfLines={2}>
            {activePlan ? `ChatGPT · ${activePlan}` : currentApi?.model || '本地指令'}
          </Text>
          <Text variant="bodyMedium" style={styles.bodyText}>
            {activePlan
              ? '此模型的请求使用已授权的 ChatGPT 套餐。'
              : currentApi
                ? '消息会随当前对话内容发送到你设置的服务。'
                : '常用手机指令会在此设备上解析。'}
          </Text>
        </View>
      </View>
      {subscription.supported && (
        <ChatGptSettings
          subscription={subscription}
          fallbackLabel="本地指令"
          disabled={!!busy}
          onBusyChange={setSubscriptionBusy}
        />
      )}
      <View style={[styles.surface, styles.form]}>
        <View style={styles.intro}>
          <Text accessibilityRole="header" variant="titleLarge" style={styles.mode}>
            API 模型连接
          </Text>
          <Text variant="bodyMedium" style={styles.bodyText}>
            选择服务商或填写兼容 OpenAI 的地址。请选择支持对话的模型，也可手动输入模型 ID。
          </Text>
        </View>
        <View style={styles.presets}>
          {modelPresets.map((preset) => {
            const selected = providerOrigin(draft.baseUrl) === providerOrigin(preset.baseUrl);
            return (
              <Chip
                key={preset.baseUrl}
                mode="flat"
                selected={selected}
                showSelectedCheck={false}
                disabled={!!busy || subscriptionBusy}
                accessibilityLabel={`服务商 ${preset.name}`}
                accessibilityState={{ selected, disabled: !!busy || subscriptionBusy }}
                onPress={() => editEndpoint(preset.baseUrl)}
                style={[styles.presetChip, selected && styles.selectedPreset]}
                textStyle={{ color: selected ? colors.blue : colors.body }}
              >
                {preset.name}
              </Chip>
            );
          })}
        </View>
        <TextInput
          {...inputProps}
          label="服务地址"
          accessibilityLabel="服务地址"
          value={draft.baseUrl}
          placeholder="https://api.openai.com/v1"
          keyboardType="url"
          onChangeText={editEndpoint}
        />
        {draft.baseUrl.trim().replace(/\/+$/, '') === 'https://api.anthropic.com/v1' && (
          <Text variant="bodySmall" style={styles.muted}>
            使用 Claude Console 组织的 API 密钥。已领取的 API 额度按组织账单抵扣，Claude.ai
            聊天额度另外计算。
          </Text>
        )}
        <TextInput
          {...inputProps}
          label="API 密钥"
          accessibilityLabel="API 密钥"
          value={draft.apiKey}
          placeholder="输入 API Key"
          secureTextEntry={!showKey}
          onChangeText={(text) => edit('apiKey', text)}
          right={
            <TextInput.Icon
              icon={materialIcon(showKey ? 'visibility-off' : 'visibility')}
              accessibilityLabel={showKey ? '隐藏密钥' : '显示密钥'}
              color={colors.muted}
              disabled={!!busy || subscriptionBusy}
              forceTextInputFocus={false}
              onPress={() => setShowKey((value) => !value)}
            />
          }
        />
        <View style={styles.hintRow}>
          <MaterialIcons name="lock-outline" size={16} color={colors.muted} />
          <Text variant="bodySmall" style={[styles.muted, styles.flex]}>
            {Platform.OS === 'web'
              ? '网页预览仅在当前页面保留密钥，刷新后会切换至本地模式。'
              : '密钥保存在此设备的系统安全存储中。'}
          </Text>
        </View>
        <ModelSelector
          baseUrl={draft.baseUrl}
          apiKey={draft.apiKey}
          value={draft.model}
          disabled={!!busy || subscriptionBusy}
          onChange={(value) => edit('model', value)}
        />
        {notice && (
          <View
            accessibilityLiveRegion="polite"
            style={[styles.notice, notice.error && styles.errorNotice]}
          >
            <MaterialIcons
              name={notice.error ? 'error-outline' : 'check-circle-outline'}
              size={19}
              color={notice.error ? errorInk : success}
            />
            <Text
              variant="bodyMedium"
              style={[styles.flex, { color: notice.error ? errorInk : success }]}
            >
              {notice.text}
            </Text>
          </View>
        )}
        <View style={styles.buttonRow}>
          <Button
            mode="contained"
            buttonColor={colors.blue}
            textColor={colors.white}
            icon={materialIcon('check')}
            accessibilityLabel="保存配置"
            disabled={!!busy || subscriptionBusy}
            loading={busy === 'save'}
            contentStyle={styles.touchTarget}
            onPress={() => void commit(false)}
          >
            保存配置
          </Button>
          {(config || activePlan) && (
            <Button
              textColor={colors.blue}
              accessibilityLabel="移除配置并切换至本地"
              disabled={!!busy || subscriptionBusy}
              loading={busy === 'reset'}
              contentStyle={styles.touchTarget}
              onPress={() => void commit(true)}
            >
              移除配置并切换至本地
            </Button>
          )}
        </View>
      </View>
    </ScrollView>
  );
}

function dateLabel(time: number) {
  const date = new Date(time);
  if (!Number.isFinite(date.getTime())) return '';
  const now = new Date();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const clock = `${String(date.getHours()).padStart(2, '0')}:${minutes}`;
  if (date.toDateString() === now.toDateString()) return `今天 ${clock}`;
  const prefix = date.getFullYear() === now.getFullYear() ? '' : `${date.getFullYear()}年`;
  return `${prefix}${date.getMonth() + 1}月${date.getDate()}日 ${clock}`;
}

export function HistoryScreen({
  conversations,
  onOpen,
  onDelete,
  onNew,
}: {
  conversations: Conversation[];
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onNew: () => void;
}) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <FlatList
      style={styles.page}
      contentContainerStyle={styles.historyBody}
      data={sorted}
      extraData={confirmId}
      keyExtractor={(chat) => chat.id}
      ListHeaderComponent={
        sorted.length ? (
          <View style={styles.historyHeader}>
            <Text variant="labelLarge" style={styles.muted}>
              {sorted.length} 段对话
            </Text>
            <Button
              mode="contained-tonal"
              icon={materialIcon('edit-note')}
              buttonColor={colors.lightBlue}
              textColor={colors.blue}
              accessibilityLabel="新对话"
              contentStyle={styles.touchTarget}
              onPress={onNew}
            >
              新对话
            </Button>
          </View>
        ) : null
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          <MaterialIcons name="history" size={36} color={colors.muted} />
          <Text variant="titleLarge" style={styles.mode}>
            还没有对话
          </Text>
          <Text variant="bodyMedium" style={styles.emptyText}>
            发送第一条指令后，可以从这里继续对话。
          </Text>
          <Button
            mode="contained"
            icon={materialIcon('add')}
            accessibilityLabel="开始新对话"
            buttonColor={colors.blue}
            textColor={colors.white}
            contentStyle={styles.touchTarget}
            onPress={onNew}
          >
            开始新对话
          </Button>
        </View>
      }
      ItemSeparatorComponent={() => <Divider style={styles.divider} />}
      renderItem={({ item: chat }) => (
        <View>
          <View style={styles.historyRow}>
            <TouchableRipple
              accessibilityRole="button"
              accessibilityLabel={`打开对话，${chat.title}`}
              onPress={() => onOpen(chat.id)}
              rippleColor="#DCE9FA"
              style={[styles.flex, styles.rowRipple]}
            >
              <View style={styles.historyOpen}>
                <MaterialIcons name="chat-bubble-outline" size={22} color={colors.muted} />
                <View style={styles.flex}>
                  <Text numberOfLines={2} variant="titleMedium" style={styles.rowTitle}>
                    {chat.title}
                  </Text>
                  <Text variant="bodySmall" style={styles.muted}>
                    {[dateLabel(chat.updatedAt), `${chat.messages.length} 条消息`]
                      .filter(Boolean)
                      .join('  ·  ')}
                  </Text>
                </View>
              </View>
            </TouchableRipple>
            <IconButton
              icon={materialIcon('delete-outline')}
              accessibilityLabel={`删除对话，${chat.title}`}
              iconColor={colors.muted}
              size={21}
              style={styles.deleteButton}
              onPress={() => setConfirmId(confirmId === chat.id ? null : chat.id)}
            />
          </View>
          {confirmId === chat.id && (
            <View style={styles.confirmBox}>
              <Text variant="bodyMedium" style={styles.bodyText}>
                永久删除这段对话？
              </Text>
              <View style={styles.confirmActions}>
                <Button
                  textColor={colors.muted}
                  accessibilityLabel="取消"
                  onPress={() => setConfirmId(null)}
                >
                  取消
                </Button>
                <Button
                  textColor={errorInk}
                  accessibilityLabel="确认删除"
                  onPress={() => {
                    setConfirmId(null);
                    onDelete(chat.id);
                  }}
                >
                  确认删除
                </Button>
              </View>
            </View>
          )}
        </View>
      )}
    />
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.surface },
  settingsBody: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    padding: 16,
    paddingTop: 8,
    paddingBottom: 32,
    gap: 12,
  },
  surface: { backgroundColor: colors.white, borderRadius: 20, padding: 18 },
  profile: { flexDirection: 'row', gap: 13 },
  disc: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#DAE9FF',
  },
  flex: { flex: 1, minWidth: 0 },
  mode: { color: colors.ink, fontSize: 21, lineHeight: 29, fontWeight: '400' },
  bodyText: { color: colors.body, lineHeight: 21 },
  muted: { color: colors.muted },
  form: { gap: 13 },
  intro: { gap: 4 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  presetChip: { borderRadius: 18, backgroundColor: colors.surface },
  selectedPreset: { backgroundColor: colors.lightBlue },
  input: { backgroundColor: colors.white, fontSize: 16 },
  outline: { borderRadius: 8 },
  hintRow: { flexDirection: 'row', gap: 7, alignItems: 'flex-start', marginTop: -3 },
  notice: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    backgroundColor: '#E2F2E7',
  },
  errorNotice: { backgroundColor: errorContainer },
  buttonRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginTop: 3 },
  touchTarget: { minHeight: 44 },
  historyBody: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 32,
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 8,
    paddingLeft: 6,
  },
  historyRow: { flexDirection: 'row', alignItems: 'center' },
  rowRipple: { borderRadius: 12 },
  historyOpen: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    minHeight: 72,
    paddingVertical: 13,
    paddingHorizontal: 8,
  },
  rowTitle: { color: colors.ink, fontSize: 16, lineHeight: 24, fontWeight: '500', marginBottom: 2 },
  deleteButton: { width: 44, height: 44, marginHorizontal: 0 },
  divider: { backgroundColor: colors.line, marginLeft: 41, marginRight: 4 },
  confirmBox: {
    backgroundColor: errorContainer,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
    marginBottom: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  confirmActions: { flexDirection: 'row', alignItems: 'center', marginLeft: 'auto' },
  empty: { paddingVertical: 60, paddingHorizontal: 12, gap: 12, alignItems: 'center' },
  emptyText: { color: colors.muted, textAlign: 'center', marginBottom: 6 },
});
