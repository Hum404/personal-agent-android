import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, FlatList, Keyboard, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { ActivityIndicator, Button, Dialog, Portal, Text, TextInput, TouchableRipple } from 'react-native-paper';
import { deviceControl, describeDeviceStep, type DeviceAction, type DeviceApp, type DeviceTaskStatus } from './deviceControl';
import { colors as c, materialIcon } from './theme';

type Props = {
  action: DeviceAction | null;
  onDismiss: () => void;
  onStarted: (app: DeviceApp) => void;
};

function running(status: DeviceTaskStatus | null): boolean {
  return status?.state === 'waiting' || status?.state === 'active';
}

export default function DeviceTaskDialog({ action, onDismiss, onStarted }: Props) {
  const { height } = useWindowDimensions();
  const [apps, setApps] = useState<DeviceApp[] | null>(null);
  const [appsError, setAppsError] = useState(false);
  const [selected, setSelected] = useState<DeviceApp | null>(null);
  const [query, setQuery] = useState('');
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [status, setStatus] = useState<DeviceTaskStatus | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const mounted = useRef(false);
  const revision = useRef(0);
  const hasSteps = !!action?.steps.length;
  const active = running(status);

  const refreshStatus = useCallback(async () => {
    if (!deviceControl) return;
    const revisionId = ++revision.current;
    const [task, access] = await Promise.allSettled([
      deviceControl.getTaskStatus(), deviceControl.isAccessibilityEnabled(),
    ]);
    if (!mounted.current || revision.current !== revisionId) return;
    setStatus(task.status === 'fulfilled' ? task.value : null);
    setStatusError(task.status === 'rejected');
    setEnabled(access.status === 'fulfilled' ? access.value : null);
  }, []);

  const loadApps = useCallback(async () => {
    if (!deviceControl) return;
    setAppsError(false);
    try {
      const result = await deviceControl.getApps();
      if (!mounted.current) return;
      setApps(result);
      const target = action?.app.trim().toLowerCase();
      const matches = target ? result.filter((app) =>
        app.packageName.toLowerCase() === target || app.label.trim().toLowerCase() === target) : [];
      if (matches.length === 1) setSelected(matches[0]);
    } catch {
      if (mounted.current) setAppsError(true);
    }
  }, [action]);

  useEffect(() => {
    mounted.current = true;
    void loadApps();
    void refreshStatus();
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshStatus();
    });
    return () => {
      mounted.current = false;
      revision.current++;
      listener.remove();
    };
  }, [loadApps, refreshStatus]);

  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void refreshStatus();
    }, 1800);
    return () => clearInterval(timer);
  }, [active, refreshStatus]);

  async function start() {
    if (!deviceControl || !selected || locked.current || !status || active || (hasSteps && !enabled)) return;
    locked.current = true;
    setBusy(true);
    setFeedback('');
    Keyboard.dismiss();
    try {
      const current = await deviceControl.getTaskStatus();
      if (!mounted.current) return;
      if (running(current)) {
        setStatus(current);
        return;
      }
      if (hasSteps && !(await deviceControl.isAccessibilityEnabled())) {
        setEnabled(false);
        return;
      }
      await deviceControl.startTask(selected.packageName, action?.steps ?? []);
      if (mounted.current) onStarted(selected);
    } catch {
      if (mounted.current) {
        setFeedback(hasSteps ? '任务未启动。请检查辅助服务和所选应用后重试。' : '未能打开此应用。请重新选择可用的应用。');
        void refreshStatus();
      }
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function stop() {
    if (!deviceControl || locked.current) return;
    locked.current = true;
    setBusy(true);
    setFeedback('');
    try {
      await deviceControl.stopTask();
      await refreshStatus();
    } catch {
      if (mounted.current) setFeedback('未能停止任务，请重试或在目标应用的确认面板中停止。');
    } finally {
      locked.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const term = query.trim().toLowerCase();
  const matches = apps?.filter((app) =>
    app.label.toLowerCase().includes(term) || app.packageName.toLowerCase().includes(term)) ?? [];
  const notice = feedback || (statusError ? '未能读取手机任务状态。' : '');
  const lastTask = !action && status && (status.state === 'completed' || status.state === 'stopped')
    ? '上次任务 · ' + (status.appName || status.packageName || '') + '\n' +
      (status.message || (status.state === 'completed' ? '已完成' : '已停止'))
    : '';
  const close = () => { if (!locked.current) onDismiss(); };
  const canStart = !!deviceControl && !!selected && !!status && !active && (!hasSteps || enabled === true) && !busy;

  return (
    <Portal>
      <Dialog visible onDismiss={close} dismissable={!busy} dismissableBackButton={!busy}
        style={[s.dialog, { maxHeight: Math.max(200, height - 100) }]}>
        <Dialog.Title>手机操控</Dialog.Title>
        {!deviceControl ? (
          <Dialog.Content>
            <Text style={s.body}>请在 Android 手机上的 Ada 安装包中打开此功能，选择本机应用并确认操作。</Text>
          </Dialog.Content>
        ) : active && status ? (
          <Dialog.ScrollArea style={s.area}>
            <ScrollView contentContainerStyle={s.content}>
              <Text style={s.title}>正在进行的任务</Text>
              <Text style={s.appLabel}>{status.appName || status.packageName}</Text>
              {status.stepCount > 0 && <Text style={s.muted}>第 {status.stepIndex + 1} 步，共 {status.stepCount} 步</Text>}
              <Text style={s.body}>{status.message || '请在目标应用中查看并确认下一步。'}</Text>
              {!!feedback && <Text accessibilityLiveRegion="polite" style={s.warning}>{feedback}</Text>}
            </ScrollView>
          </Dialog.ScrollArea>
        ) : (
          <Dialog.ScrollArea style={s.area}>
            {appsError ? (
              <View style={s.content}>
                <Text style={s.body}>未能读取可打开的应用。</Text>
                <Button compact onPress={loadApps} style={s.left}>重新读取</Button>
              </View>
            ) : !apps ? (
              <View style={s.loading}><ActivityIndicator size={22} /><Text style={s.body}>正在读取应用…</Text></View>
            ) : !selected ? (
              <View style={s.picker}>
                <Text style={s.title}>选择应用</Text>
                {!!lastTask && <Text style={s.muted}>{lastTask}</Text>}
                {action && <Text style={s.body}>任务指定了「{action.app}」。请选择要打开的应用。</Text>}
                <TextInput mode="outlined" dense value={query} onChangeText={setQuery} placeholder="搜索名称或包名"
                  accessibilityLabel="搜索应用" autoCapitalize="none" autoCorrect={false}
                  left={<TextInput.Icon icon={materialIcon('search')} />} style={s.field} />
                <FlatList
                  style={s.apps}
                  data={matches} keyExtractor={(app) => app.packageName} keyboardShouldPersistTaps="handled"
                  ListEmptyComponent={<Text style={s.empty}>{apps.length ? '没有匹配的应用。试试其他名称或包名。' : '此设备上没有可打开的应用。'}</Text>}
                  renderItem={({ item }) => (
                    <TouchableRipple accessibilityRole="button" accessibilityLabel={item.label + '，' + item.packageName}
                      style={s.appRow} onPress={() => { Keyboard.dismiss(); setSelected(item); setFeedback(''); }}>
                      <View style={s.row}>
                        <View style={s.appInfo}>
                          <Text style={s.appLabel}>{item.label}</Text>
                          <Text style={s.muted}>{item.packageName}</Text>
                        </View>
                        <MaterialIcons name="chevron-right" size={21} color={c.muted} />
                      </View>
                    </TouchableRipple>
                  )}
                />
              </View>
            ) : (
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
                <Text style={s.title}>目标应用</Text>
                {action && action.app !== selected.label && action.app !== selected.packageName &&
                  <Text style={s.muted}>任务指定「{action.app}」</Text>}
                <View style={s.row}>
                  <View style={s.appInfo}>
                    <Text style={s.appLabel}>{selected.label}</Text>
                    <Text selectable style={s.muted}>{selected.packageName}</Text>
                  </View>
                  <Button compact onPress={() => { setSelected(null); setQuery(''); setFeedback(''); }}
                    disabled={busy}>更换</Button>
                </View>
                {hasSteps && action ? (
                  <>
                    <Text style={s.title}>操作步骤</Text>
                    {action.steps.map((step, index) => (
                      <Text key={index} style={s.body}>{index + 1}. {describeDeviceStep(step)}</Text>
                    ))}
                    <View style={s.permission}>
                      <Text style={s.appLabel}>辅助服务{enabled === null ? ' · 状态未知' : enabled ? ' · 已开启' : ' · 未开启'}</Text>
                      <Text style={s.body}>{enabled
                        ? 'Ada 会在本机识别界面控件，每一步都由你在目标应用中确认。'
                        : '在系统无障碍设置中开启「Ada 应用内导航」，再返回此处。Ada 用它在本机识别控件，逐步向你确认操作。'}</Text>
                      {!enabled && <Button compact style={s.left} icon={materialIcon('settings')} accessibilityLabel="打开无障碍设置"
                        disabled={busy} onPress={() => {
                          deviceControl?.openAccessibilitySettings().catch(() => setFeedback('未能打开无障碍设置，请从系统设置进入。'));
                        }}>打开无障碍设置</Button>}
                    </View>
                  </>
                ) : (
                  <Text style={s.body}>仅打开此应用，无需开启辅助服务。</Text>
                )}
              </ScrollView>
            )}
            {!!notice && <Text style={s.warning} accessibilityLiveRegion="polite">{notice}</Text>}
            {(statusError || (selected && hasSteps && enabled === null)) &&
              <Button compact style={s.left} onPress={refreshStatus}>刷新状态</Button>}
          </Dialog.ScrollArea>
        )}
        <Dialog.Actions>
          <Button disabled={busy} onPress={close}>关闭</Button>
          {active ? (
            <Button disabled={busy} textColor="#B3261E" onPress={stop}>停止任务</Button>
          ) : !!deviceControl && selected ? (
            <Button mode="contained" disabled={!canStart} loading={busy} onPress={start}>
              {hasSteps ? '启动任务' : '打开应用'}
            </Button>
          ) : null}
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const s = StyleSheet.create({
  dialog: { width: '91%', maxWidth: 435, alignSelf: 'center', marginHorizontal: 0 },
  area: { paddingHorizontal: 22, borderTopWidth: 0, borderBottomWidth: 0, marginBottom: 4, minHeight: 0 },
  content: { gap: 10, paddingBottom: 10 },
  picker: { flexShrink: 1, minHeight: 0, gap: 8 },
  apps: { flexGrow: 0, flexShrink: 1 },
  field: { backgroundColor: c.white },
  title: { fontSize: 13, fontWeight: '600', color: c.blue },
  appLabel: { fontSize: 16, lineHeight: 23, fontWeight: '500', color: c.ink },
  body: { fontSize: 14, lineHeight: 22, color: c.body },
  muted: { fontSize: 12, lineHeight: 18, color: c.muted },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  appInfo: { flex: 1, minWidth: 0 },
  appRow: { paddingVertical: 9, paddingHorizontal: 3, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line },
  permission: { borderRadius: 14, padding: 13, gap: 7, backgroundColor: '#E5EDFA' },
  warning: { fontSize: 13, lineHeight: 19, color: '#963512', paddingVertical: 5 },
  left: { alignSelf: 'flex-start' },
  empty: { paddingVertical: 16, fontSize: 14, color: c.muted },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
});
