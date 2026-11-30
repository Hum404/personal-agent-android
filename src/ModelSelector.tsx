import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FlatList, Keyboard, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Button, Dialog, Portal, Text, TextInput, TouchableRipple } from 'react-native-paper';

import { fetchProviderModels } from './modelDiscovery';
import { colors, materialIcon } from './theme';

type ModelList = Awaited<ReturnType<typeof fetchProviderModels>>;

type Props = {
  baseUrl: string;
  apiKey: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
};

export default function ModelSelector({ baseUrl, apiKey, value, disabled, onChange }: Props) {
  const { height } = useWindowDimensions();
  const [result, setResult] = useState<ModelList | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState('');
  const request = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    setResult(null);
    setError('');
    setLoading(false);
    setVisible(false);
    setQuery('');
    return () => {
      const pending = request.current;
      request.current = null;
      pending?.abort();
    };
  }, [baseUrl, apiKey]);

  useLayoutEffect(() => {
    if (disabled) {
      request.current?.abort();
      request.current = null;
      setLoading(false);
      setVisible(false);
    }
  }, [disabled]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') setVisible(false);
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [visible]);

  function openPicker() {
    Keyboard.dismiss();
    setQuery('');
    setVisible(true);
  }

  async function load() {
    if (request.current || disabled) return;
    Keyboard.dismiss();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setResult(null);
    setError('');
    try {
      const next = await fetchProviderModels(
        { baseUrl: baseUrl.trim(), apiKey: apiKey.trim() },
        controller.signal,
      );
      if (request.current !== controller) return;
      setResult(next);
      if (next.models.length) openPicker();
    } catch (cause) {
      if (request.current === controller) {
        setError(cause instanceof Error ? cause.message : '获取模型失败，请稍后重试。');
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  const models = result?.models ?? [];
  const search = query.trim().toLowerCase();
  const filtered = search ? models.filter((id) => id.toLowerCase().includes(search)) : models;
  const sourceNote =
    result?.source === 'catalog'
      ? '公开模型目录 · ' + (result.notice || '当前账户的访问权限尚未验证。')
      : result?.notice;
  const loadLabel = loading
    ? '正在获取模型'
    : error
      ? '重试获取模型'
      : result
        ? '重新获取模型'
        : '获取模型';

  return (
    <View style={styles.container}>
      <View style={styles.buttons}>
        <Button
          mode="contained-tonal"
          icon={materialIcon('cloud-download')}
          buttonColor={colors.lightBlue}
          textColor={colors.blue}
          accessibilityLabel={loadLabel}
          loading={loading}
          disabled={disabled || loading}
          contentStyle={styles.touchTarget}
          onPress={() => void load()}
        >
          {loadLabel}
        </Button>
        {models.length > 0 && (
          <Button
            textColor={colors.blue}
            icon={materialIcon('list')}
            accessibilityLabel="选择可用模型"
            contentStyle={styles.touchTarget}
            disabled={disabled || loading}
            onPress={openPicker}
          >
            选择模型（{models.length}）
          </Button>
        )}
      </View>
      {!!sourceNote && (
        <Text accessibilityLiveRegion="polite" variant="bodySmall" style={styles.note}>
          {sourceNote}
        </Text>
      )}
      {!error && result && !models.length && (
        <Text accessibilityLiveRegion="polite" variant="bodySmall" style={styles.note}>
          列表为空。可以手动填写模型 ID，或稍后重新获取。
        </Text>
      )}
      {!!error && (
        <Text accessibilityLiveRegion="polite" variant="bodyMedium" style={styles.error}>
          {error}
        </Text>
      )}
      <TextInput
        mode="outlined"
        label="模型名称"
        accessibilityLabel="模型名称"
        value={value}
        placeholder="从列表选择或手动填写模型 ID"
        disabled={disabled}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        activeOutlineColor={colors.blue}
        outlineColor="#ADB5BE"
        textColor={colors.ink}
        style={styles.input}
        outlineStyle={styles.outline}
      />
      <Portal>
        <Dialog visible={visible} onDismiss={() => setVisible(false)} style={styles.dialog}>
          <Dialog.Title>选择模型</Dialog.Title>
          <Dialog.Content style={styles.searchArea}>
            {!!sourceNote && (
              <Text variant="bodySmall" style={styles.note}>
                {sourceNote}
              </Text>
            )}
            <TextInput
              mode="outlined"
              dense
              accessibilityLabel="筛选模型"
              placeholder="搜索模型 ID"
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
              left={<TextInput.Icon icon={materialIcon('search')} />}
              activeOutlineColor={colors.blue}
              outlineColor="#ADB5BE"
            />
          </Dialog.Content>
          <Dialog.ScrollArea style={styles.listArea}>
            <FlatList
              data={filtered}
              keyExtractor={(id) => id}
              keyboardShouldPersistTaps="handled"
              style={{ maxHeight: Math.max(84, Math.min(320, height * 0.38)) }}
              extraData={value}
              ListEmptyComponent={<Text style={styles.empty}>没有匹配的模型，请更换关键词。</Text>}
              renderItem={({ item }) => (
                <TouchableRipple
                  accessibilityRole="button"
                  accessibilityLabel={`选择模型 ${item}`}
                  accessibilityState={{ selected: item === value }}
                  onPress={() => {
                    Keyboard.dismiss();
                    onChange(item);
                    setVisible(false);
                  }}
                >
                  <View style={[styles.row, item === value && styles.selected]}>
                    <Text variant="bodyLarge" style={styles.modelId}>
                      {item}
                    </Text>
                    {item === value && <MaterialIcons name="check" size={20} color={colors.blue} />}
                  </View>
                </TouchableRipple>
              )}
            />
          </Dialog.ScrollArea>
          <Dialog.Actions>
            <Button
              textColor={colors.blue}
              accessibilityLabel="关闭模型列表"
              onPress={() => setVisible(false)}
            >
              关闭
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 8 },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 },
  touchTarget: { minHeight: 44 },
  input: { backgroundColor: colors.white, fontSize: 16 },
  outline: { borderRadius: 8 },
  dialog: {
    width: '90%',
    maxWidth: 450,
    maxHeight: '92%',
    marginHorizontal: 0,
    alignSelf: 'center',
  },
  searchArea: { gap: 8, paddingBottom: 12 },
  listArea: { paddingHorizontal: 0, marginBottom: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 48,
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  selected: { backgroundColor: colors.lightBlue },
  modelId: { flex: 1, minWidth: 0, color: colors.ink },
  note: { color: colors.muted, lineHeight: 19 },
  empty: { padding: 16, color: colors.muted },
  error: { color: '#B3261E', lineHeight: 21 },
});
