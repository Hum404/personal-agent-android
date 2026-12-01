import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, FlatList, Keyboard, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button, Dialog, Portal, RadioButton, Text, TextInput, TouchableRipple } from 'react-native-paper';
import { deviceControl, type DeviceApp, type DeviceTaskStatus } from './deviceControl';
import { colors as c, materialIcon } from './theme';

type Props = {
  initialGoal: string;
  suggestedApp?: string;
  modelName: string | null;
  onRun: (goal: string, app: DeviceApp, onProgress: (text: string) => void,
    signal: AbortSignal, shareControls: boolean) => Promise<string>;
  onResult: (text: string) => void;
  onDismiss: () => void;
};

const clockGoal = '在时钟里启动秒表';
const commonApps = [
  {
    labels: ['时钟', '時鐘', 'clock', 'desk clock'],
    packages: ['com.google.android.deskclock', 'com.android.deskclock', 'com.sec.android.app.clockpackage'],
  },
  {
    labels: ['计算器', '計算器', '計算機', 'calculator'],
    packages: ['com.android.calculator2', 'com.google.android.calculator'],
  },
];
function normalized(text: string) { return text.trim().toLowerCase(); }

function matchApp(apps: DeviceApp[], name: string): DeviceApp | null {
  const target = normalized(name);
  if (!target) return null;
  const byPackage = apps.find(app => normalized(app.packageName) === target);
  if (byPackage) return byPackage;
  const family = commonApps.find(family => family.labels.includes(target));
  const matches = apps.filter(app => {
    const label = normalized(app.label);
    return label === target || (family && (family.labels.includes(label) || family.packages.includes(app.packageName)));
  });
  return matches.length === 1 ? matches[0] : null;
}

const inProgress = (status: DeviceTaskStatus | null) => status?.state === 'waiting' || status?.state === 'active';

export default function PhoneGoalDialog({ initialGoal, suggestedApp, modelName, onRun, onResult, onDismiss }: Props) {
  const { height } = useWindowDimensions();
  const [goal, setGoal] = useState(initialGoal);
  const [apps, setApps] = useState<DeviceApp[] | null>(null);
  const [selected, setSelected] = useState<DeviceApp | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [status, setStatus] = useState<DeviceTaskStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [wanted, setWanted] = useState(suggestedApp ?? '');
  const [picker, setPicker] = useState(false);
  const [query, setQuery] = useState('');
  const [useModel, setUseModel] = useState(!!modelName);
  const [running, setRunning] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [progress, setProgress] = useState<string[]>([]);
  const [result, setResult] = useState('');
  const [notice, setNotice] = useState('');
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const revision = useRef(0);
  const selectionTouched = useRef(false);
  const stopLock = useRef(false);
  const [olderTask, setOlderTask] = useState(false);
  const runStarted = useRef(false);
  const results = useRef(onResult);
  results.current = onResult;
  const supported = !!deviceControl && typeof deviceControl.startGoalTask === 'function';
  const remote = useModel && !!modelName;
  const otherActive = !running && inProgress(status);
  const showState = running || !!result || otherActive || olderTask;
  const pkg = selected?.packageName;
  const goalTooLong = goal.trim().length > 180;

  const refresh = useCallback(async () => {
    if (!supported || !deviceControl) return;
    const generation = ++revision.current;
    const [list, access, task] = await Promise.allSettled([
      deviceControl.getApps(), deviceControl.isAccessibilityEnabled(), deviceControl.getTaskStatus(),
    ]);
    if (!mounted.current || revision.current !== generation) return;
    setEnabled(access.status === 'fulfilled' ? access.value : null);
    setStatus(task.status === 'fulfilled' ? task.value : null);
    setLoadError([list, access, task].some(item => item.status === 'rejected'));
    if (list.status === 'fulfilled') {
      setApps(list.value);
      setSelected(previous => previous ? list.value.find(app => app.packageName === previous.packageName) ?? null
        : selectionTouched.current ? null : matchApp(list.value, wanted));
    }
    if (task.status === 'fulfilled' && inProgress(task.value) && !runStarted.current) setOlderTask(true);
  }, [supported, wanted]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      revision.current++;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => sub.remove();
  }, [refresh]);

  useEffect(() => {
    if (!olderTask || !inProgress(status)) return;
    const timer = setInterval(() => { if (AppState.currentState === 'active') void refresh(); }, 1800);
    return () => clearInterval(timer);
  }, [olderTask, status?.state, refresh]);

  function pushProgress(text: string) {
    const line = text.trim();
    if (!line) return;
    setProgress(old => old[old.length - 1] === line ? old : [...old.slice(-3), line]);
  }

  function close() {
    if (controller.current || stopLock.current) return;
    Keyboard.dismiss();
    if (picker) { setPicker(false); setQuery(''); }
    else onDismiss();
  }

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); close(); }
    }
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [picker, onDismiss]);

  async function start() {
    const text = goal.trim();
    if (!deviceControl || !supported || !selected || !text || goalTooLong || !enabled || !status || otherActive ||
        olderTask || result || controller.current || stopLock.current) return;
    const ctrl = new AbortController();
    const app = selected;
    controller.current = ctrl;
    setRunning(true);
    setProgress(['正在检查目标应用和辅助服务…']);
    setNotice('');
    Keyboard.dismiss();
    try {
      const [now, access] = await Promise.all([deviceControl.getTaskStatus(), deviceControl.isAccessibilityEnabled()]);
      if (!mounted.current || ctrl.signal.aborted) return;
      setStatus(now);
      setEnabled(access);
      if (!access) { setNotice('辅助服务尚未开启。请检查后再开始。'); return; }
      if (inProgress(now)) { setOlderTask(true); return; }
      runStarted.current = true;
      const outcome = await onRun(text, app, line => {
        if (mounted.current && controller.current === ctrl && !ctrl.signal.aborted) pushProgress(line);
      }, ctrl.signal, remote);
      if (!mounted.current || controller.current !== ctrl) return;
      const message = ctrl.signal.aborted ? '已停止操控。你可以在目标应用中继续。' :
        outcome.trim() || '未收到可核实的任务结果，请检查目标应用。';
      setResult(message);
      results.current(message);
    } catch {
      if (mounted.current && controller.current === ctrl) {
        const message = ctrl.signal.aborted ? '已停止操控。你可以在目标应用中继续。' : '未能取得可核实的操控结果，请检查目标应用。';
        if (runStarted.current) { setResult(message); results.current(message); }
        else setNotice('未能检查服务状态，请刷新后重试。');
      }
    } finally {
      if (controller.current === ctrl) controller.current = null;
      if (mounted.current) {
        setRunning(false);
        setStopping(false);
        void refresh();
      }
    }
  }

  async function stop() {
    if (stopLock.current) return;
    const current = controller.current;
    if (current) {
      if (!current.signal.aborted) {
        setStopping(true);
        pushProgress('正在停止自动操作…');
        current.abort();
      }
      return;
    }
    if (!otherActive || !deviceControl) return;
    stopLock.current = true;
    setStopping(true);
    try {
      await deviceControl.stopTask();
      await refresh();
    } catch {
      if (mounted.current) setNotice('未能停止任务，请在目标应用的悬浮面板中停止。');
    } finally {
      stopLock.current = false;
      if (mounted.current) setStopping(false);
    }
  }

  function example() {
    setGoal(clockGoal);
    setWanted('时钟');
    setUseModel(false);
    selectionTouched.current = false;
    setSelected(matchApp(apps ?? [], '时钟'));
    setNotice('');
  }

  const term = normalized(query);
  const matches = (apps ?? []).filter(app => normalized(app.label).includes(term) || normalized(app.packageName).includes(term));
  const canStart = supported && !loadError && !!apps && !!goal.trim() && !goalTooLong && !!pkg && enabled === true && !!status && !showState;
  const dialogTitle = picker ? '选择目标应用' : '手机操控';
  const stateTitle = result ? '任务结果' : stopping ? '正在停止' : running && !runStarted.current
    ? '准备操控' : running || otherActive ? '正在操控' : '上次任务';
  return (
    <Portal>
      <Dialog visible onDismiss={close} dismissable={!running && !stopping} dismissableBackButton={!running && !stopping}
        style={[s.dialog, { maxHeight: Math.max(180, height - 80) }]}>
        <Dialog.Title>{dialogTitle}</Dialog.Title>
        {!supported ? (
          <Dialog.Content><Text style={s.body}>请在 Android 手机上的 Ada 安装包中使用手机操控。</Text></Dialog.Content>
        ) : picker ? (
          <Dialog.ScrollArea style={s.area}>
            <TextInput mode="outlined" dense placeholder="搜索名称或包名" accessibilityLabel="搜索目标应用"
              autoCapitalize="none" autoCorrect={false} value={query} onChangeText={setQuery}
              left={<TextInput.Icon icon={materialIcon('search')} />} style={s.field} />
            <FlatList data={matches} keyExtractor={app => app.packageName} style={s.list} keyboardShouldPersistTaps="handled"
              ListEmptyComponent={<Text style={s.body}>{apps?.length ? '没有匹配的应用。' : '没有找到可打开的应用。'}</Text>}
              renderItem={({ item }) => <TouchableRipple style={s.option} accessibilityRole="button"
                accessibilityLabel={item.label + '，' + item.packageName} onPress={() => {
                  selectionTouched.current = true; setSelected(item); setPicker(false); setQuery(''); setNotice(''); Keyboard.dismiss();
                }}>
                <View><Text style={s.strong}>{item.label}</Text><Text style={s.muted}>{item.packageName}</Text></View>
              </TouchableRipple>} />
          </Dialog.ScrollArea>
        ) : (
          <Dialog.ScrollArea style={s.area}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
              {showState ? (
                <>
                  <Text style={s.label}>{stateTitle}</Text>
                  {(selected || status?.appName) && <Text style={s.strong}>{(olderTask ? status?.appName : selected?.label) || status?.appName}</Text>}
                  {running || result ? <Text style={s.body} selectable>{goal.trim()}</Text> : null}
                  {!!progress.length && <View style={s.box} accessible={false}>
                    {progress.map((line, i) => <Text key={i} style={i === progress.length - 1 ? s.body : s.muted}>{line}</Text>)}
                  </View>}
                  <Text style={s.body} accessibilityLiveRegion="polite" selectable>
                    {result || (olderTask ? status?.message || '可在目标应用内查看任务状态。' :
                      'Ada 会根据当前页面继续操作。你可以在目标应用的悬浮面板随时停止。')}
                  </Text>
                </>
              ) : (
                <>
                  <TextInput label="操控目标" accessibilityLabel="操控目标" mode="outlined" multiline maxLength={500}
                    placeholder={remote ? '写下要完成的操作，或要核对的页面结果' : '写下要查看的页面，或启动、暂停秒表'}
                    value={goal} onChangeText={setGoal} style={s.field} />
                  {goalTooLong && <Text style={s.warning} accessibilityLiveRegion="polite">请将本次操控目标缩短到 180 个字符以内。</Text>}
                  <Button compact icon={materialIcon('schedule')} style={s.left} accessibilityLabel="使用时钟示例" onPress={example}>示例：启动秒表</Button>
                  <View style={s.appSection}>
                    <Text style={s.label}>目标应用</Text>
                    {selected ? <><Text style={s.strong}>{selected.label}</Text><Text selectable style={s.muted}>{pkg}</Text></>
                      : <Text style={s.body}>{apps === null && !loadError ? '正在读取本机应用…' :
                        wanted ? '请从本机应用中选择与「' + wanted + '」对应的应用。' : '从本机已安装的应用中选择。'}</Text>}
                    <Button compact style={s.left} icon={materialIcon('apps')} accessibilityLabel="选择目标应用"
                      disabled={!apps?.length} onPress={() => { Keyboard.dismiss(); setPicker(true); setQuery(''); }}>
                      {selected ? '更换应用' : '选择应用'}
                    </Button>
                  </View>
                  {modelName && <>
                    <Text style={s.label}>规划方式</Text>
                    <RadioButton.Group value={remote ? 'model' : 'local'} onValueChange={value => setUseModel(value === 'model')}>
                      <RadioButton.Item mode="android" label="使用已连接模型" accessibilityLabel="使用已连接模型" value="model" style={s.radio} />
                      <RadioButton.Item mode="android" label="仅在本机规划" accessibilityLabel="仅在本机规划" value="local" style={s.radio} />
                    </RadioButton.Group>
                  </>}
                  <View style={s.box}>
                    <Text style={s.strong} selectable>{remote ? modelName : '本机规划'}</Text>
                    <Text style={s.body}>{remote
                      ? '开始后，Ada 可在所选应用中自行点击普通按钮、切换开关、滚动或返回，并读取当前页面的结果来核对目标。'
                      : 'Ada 在本机切换或核对页面，也可在支持的系统时钟中启动或暂停秒表。目标和界面信息只在手机上处理。'}</Text>
                    {remote && <Text style={s.body}>点击「开始操控」，即同意向上述模型发送你填写的目标、所选应用中相关控件的标识、类型、短标签和状态，以及可见读数和最近几步操作。</Text>}
                    <Text style={s.muted}>你可以随时在悬浮面板停止并手动接管。</Text>
                  </View>
                  {enabled !== true && (
                    <View style={s.appSection}>
                      <Text style={s.strong}>{enabled === false ? '需要开启辅助服务' : '正在检查辅助服务'}</Text>
                      <Text style={s.body}>在系统无障碍设置中开启「Ada 应用内导航」，然后返回这里。</Text>
                      <Button compact style={s.left} accessibilityLabel="打开无障碍设置" icon={materialIcon('settings')}
                        onPress={() => deviceControl?.openAccessibilitySettings().catch(() => {
                          if (mounted.current) setNotice('未能打开无障碍设置，请在系统设置中开启服务。');
                        })}>打开无障碍设置</Button>
                    </View>
                  )}
                </>
              )}
              {loadError && !running && !result && <View><Text style={s.warning}>未能读取完整的设备状态。</Text>
                <Button compact style={s.left} onPress={refresh}>刷新状态</Button></View>}
              {!!notice && <Text accessibilityLiveRegion="polite" style={s.warning}>{notice}</Text>}
            </ScrollView>
          </Dialog.ScrollArea>
        )}
        <Dialog.Actions style={s.actions}>
          {!running && !stopping && <Button onPress={close}>{picker ? '返回' : '关闭'}</Button>}
          {(running || otherActive) && <Button textColor="#B3261E" disabled={stopping} onPress={stop}
            accessibilityLabel="停止并手动接管">{stopping ? '正在停止…' : '停止并手动接管'}</Button>}
          {supported && !picker && !showState && <Button mode="contained" disabled={!canStart} accessibilityLabel="开始操控" onPress={start}>开始操控</Button>}
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

const s = StyleSheet.create({
  dialog: { width: '92%', maxWidth: 450, alignSelf: 'center', marginHorizontal: 0 },
  area: { borderTopWidth: 0, borderBottomWidth: 0, paddingHorizontal: 22, minHeight: 0, marginBottom: 8 },
  content: { gap: 10, paddingBottom: 7 },
  field: { backgroundColor: c.white },
  strong: { color: c.ink, fontSize: 16, lineHeight: 23, fontWeight: '500' },
  label: { color: c.blue, fontSize: 13, lineHeight: 20, fontWeight: '600' },
  body: { color: c.body, fontSize: 14, lineHeight: 22 },
  muted: { color: c.muted, fontSize: 12, lineHeight: 18 },
  warning: { color: '#963512', fontSize: 14, lineHeight: 21 },
  box: { padding: 13, backgroundColor: '#E4EDFA', borderRadius: 15, gap: 6 },
  appSection: { gap: 4 },
  left: { alignSelf: 'flex-start' },
  list: { flexGrow: 0, flexShrink: 1 },
  option: { paddingVertical: 9, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.line },
  radio: { paddingHorizontal: 0, paddingVertical: 0 },
  actions: { flexWrap: 'wrap', gap: 3 },
});
