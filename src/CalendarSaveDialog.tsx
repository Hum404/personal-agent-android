import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Button, Checkbox, Dialog, Portal, RadioButton, Text } from 'react-native-paper';
import * as Calendar from 'expo-calendar';
import { CalendarHistoryWriteError, CalendarSaveError, calendarLabel, localCalendarTitle, localEventTime, readCalendarAccess, reviewedCalendarSave,
  type CalendarAccess, type CalendarAction, type CalendarChoice } from './chatCalendar';
import { colors as c } from './theme';

type Props = {
  action: CalendarAction;
  onDismiss: () => void;
  onWillSave: () => Promise<void>;
  onSaved: (message: string) => void;
  onDraftOpened: (message: string) => void;
  onSaveUncertain?: (message: string) => void;
};

export function CalendarSaveDialog({ action, onDismiss, onWillSave, onSaved, onDraftOpened, onSaveUncertain }: Props) {
  const android = Platform.OS === 'android';
  const { height } = useWindowDimensions();
  const [access, setAccess] = useState<CalendarAccess | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [remind, setRemind] = useState(false);
  const active = useRef(true);
  const lock = useRef(false);
  const finished = useRef(false);
  const reading = useRef(0);
  const save = useMemo(() => reviewedCalendarSave(Calendar, action), [action]);

  async function refresh(ask = false) {
    if (!android || lock.current || finished.current) return;
    const sequence = ++reading.current;
    if (ask) { lock.current = true; setBusy(true); }
    try {
      const state = await readCalendarAccess(Calendar, ask);
      if (!active.current || reading.current !== sequence) return;
      setAccess(state);
      setSelected(previous => state.kind === 'ready'
        ? state.calendars.find(item => item.id === previous)?.id ?? state.calendars[0]?.id ?? '' : '');
      setNotice(state.kind === 'permission' && ask ? '尚未获得日历访问权限，也可以手动打开系统日历草稿。' : '');
    } catch {
      if (active.current && reading.current === sequence) {
        setAccess({ kind: 'unavailable' });
        setNotice('未能读取安卓日历。可以刷新，或手动打开系统日历草稿。');
      }
    } finally {
      if (ask) { lock.current = false; if (active.current) setBusy(false); }
    }
  }

  useEffect(() => {
    active.current = true;
    if (android) void refresh();
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active' && !finished.current) void refresh();
    });
    return () => { active.current = false; reading.current++; listener.remove(); };
  }, [android]);

  async function submit(draft: boolean) {
    if (lock.current || finished.current || !android || (!draft && (uncertain || access?.kind !== 'ready'))) return;
    lock.current = true;
    reading.current++;
    setBusy(true);
    setNotice('');
    try {
      if (draft) {
        try {
          await Calendar.createEventInCalendarAsync({
            title: action.title, startDate: new Date(action.start), endDate: new Date(action.end),
          });
        } catch {
          setNotice('无法打开系统日历草稿。可复制上面的标题和时间，在你使用的日历中添加。');
          return;
        }
        finished.current = true;
        if (active.current) onDraftOpened('已打开系统日历草稿，请在日历中确认是否保存。');
      } else if (access?.kind === 'ready') {
        const target = access.calendars.find(item => item.id === selected);
        if (access.calendars.length && !target) {
          setNotice('请选择要保存到的日历。');
          return;
        }
        const choice: CalendarChoice = target ? { kind: 'existing', id: target.id } : { kind: 'local' };
        const receipt = await save(choice, remind, onWillSave);
        finished.current = true;
        const reminder = receipt.reminder === 'verified' ? '已设置开始时提醒，通知由系统日历发送。'
          : receipt.reminder === 'unconfirmed' ? '未能确认开始时提醒，请在日历中核对。' : '';
        if (active.current) onSaved('已将「' + action.title + '」保存到「' + (target ? calendarLabel(target) : localCalendarTitle) + '」。' + reminder);
      }
    } catch (failure) {
      if (active.current) {
        if (failure instanceof CalendarSaveError) {
          finished.current = true;
          setUncertain(true);
          onSaveUncertain?.(failure.message);
        }
        setNotice(failure instanceof CalendarSaveError || failure instanceof CalendarHistoryWriteError
          ? failure.message : '未能准备好所选日历。请刷新后重新选择，或手动打开系统日历草稿。');
      }
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }

  const close = () => { if (!lock.current) onDismiss(); };
  const ready = access?.kind === 'ready';
  return <Portal>
    <Dialog visible onDismiss={close} dismissable={!busy} dismissableBackButton={!busy}
      style={[s.dialog, { maxHeight: Math.max(220, height - 92) }]}>
      <Dialog.Title>保存日程</Dialog.Title>
      <Dialog.ScrollArea style={s.area}>
        <ScrollView contentContainerStyle={s.body}>
          <Text selectable style={s.name}>{action.title}</Text>
          <Text selectable style={s.time}>开始　{localEventTime(action.start)}{'\n'}结束　{localEventTime(action.end)}</Text>
          <Text style={s.muted}>按设备本地时间显示</Text>
          {android ? <>
            {!access && <Text style={s.info}>正在读取日历状态…</Text>}
            {access?.kind === 'permission' && <View style={s.box}>
              <Text style={s.info}>要在聊天中保存，Ada 需要系统日历权限以列出可写日历并添加这项日程。</Text>
              {access.canAskAgain
                ? <Button compact disabled={busy} onPress={() => refresh(true)}>允许日历访问</Button>
                : <Button compact disabled={busy} onPress={() => Linking.openSettings().catch(() =>
                    setNotice('请在系统设置的 Ada 应用权限中开启日历访问。'))}>前往应用权限设置</Button>}
            </View>}
            {ready && <View style={s.box}>
              <Text style={s.label}>保存到</Text>
              {access.calendars.length
                ? <RadioButton.Group value={selected} onValueChange={setSelected}>
                    {access.calendars.map(item => <View key={item.id}>
                      <RadioButton.Item position="leading" label={calendarLabel(item)} value={item.id}
                        disabled={busy || uncertain} style={s.radio} labelStyle={s.radioLabel}/>
                      <Text style={s.account}>{item.source?.isLocalAccount ? '本机' : item.source?.name || '设备日历'} · #{item.id}</Text>
                    </View>)}
                  </RadioButton.Group>
                : <Text style={s.info}>此设备没有可写日历。确认后将在手机上创建「{localCalendarTitle}」并保存这项日程。</Text>}
            </View>}
            {ready && <View>
              <Checkbox.Item position="leading" label="开始时提醒" status={remind ? 'checked' : 'unchecked'}
                onPress={() => setRemind(!remind)} disabled={busy || uncertain} style={s.radio} labelStyle={s.radioLabel} />
              {remind && <Text style={s.muted}>通知由系统日历发送，取决于其通知权限和设备设置。打开草稿时请在日历中设置提醒。</Text>}
            </View>}
            {access?.kind === 'unavailable' && !notice && <Text style={s.info}>这台设备的日历服务不可用。</Text>}
            {!!notice && <Text style={s.warning} accessibilityLiveRegion="polite">{notice}</Text>}
            {access && !uncertain && (notice || access.kind === 'unavailable') &&
              <Button compact style={s.left} disabled={busy} onPress={() => refresh()}>刷新日历</Button>}
            {!uncertain && <Button compact style={s.left} disabled={busy} onPress={() => submit(true)}>手动打开系统日历草稿</Button>}
          </> : <Text style={s.info}>可复制上面的标题和时间，或在安卓手机版 Ada 中保存到日历。</Text>}
        </ScrollView>
      </Dialog.ScrollArea>
      <Dialog.Actions>
        <Button onPress={close} disabled={busy}>{uncertain ? '关闭' : '取消'}</Button>
        {android && ready && !uncertain &&
          <Button mode="contained" loading={busy} disabled={busy || (!!access.calendars.length && !selected)}
            onPress={() => submit(false)}>{access.calendars.length ? '确认保存' : '创建本机日历并保存'}</Button>}
      </Dialog.Actions>
    </Dialog>
  </Portal>;
}

const s = StyleSheet.create({
  dialog: { width: '92%', maxWidth: 430, alignSelf: 'center', marginHorizontal: 0 },
  area: { paddingHorizontal: 22, borderTopWidth: 0, borderBottomWidth: 0, minHeight: 0 },
  body: { gap: 8, paddingBottom: 8 },
  name: { color: c.ink, fontSize: 19, lineHeight: 26, fontWeight: '600' },
  time: { color: c.body, fontSize: 15, lineHeight: 23 },
  muted: { color: c.muted, fontSize: 12 },
  box: { backgroundColor: '#E5EDFA', borderRadius: 14, paddingVertical: 11, paddingHorizontal: 12, gap: 5 },
  label: { color: c.blue, fontWeight: '600', fontSize: 13 },
  info: { color: c.body, fontSize: 14, lineHeight: 22 },
  radio: { paddingHorizontal: 0, paddingVertical: 1 },
  radioLabel: { textAlign: 'left', color: c.ink },
  account: { marginLeft: 40, color: c.muted, fontSize: 12, lineHeight: 16 },
  left: { alignSelf: 'flex-start' },
  warning: { color: '#963512', fontSize: 14, lineHeight: 21 },
});
