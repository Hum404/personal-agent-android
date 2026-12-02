import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Button, SegmentedButtons, Text } from 'react-native-paper';
import { adbControl, deviceControl } from './deviceControl';
import type { AdbStatus, PhoneBackend } from './phoneBackend';
import { colors } from './theme';

type Props = { backend: PhoneBackend; onChange: (value: PhoneBackend) => Promise<void> };

export default function PhoneControlSettings({backend, onChange}: Props) {
  const [status,setStatus] = useState<AdbStatus | null>(null);
  const [access,setAccess] = useState<boolean | null>(null);
  const [busy,setBusy] = useState(false);
  const [notice,setNotice] = useState('');
  const revision = useRef(0);
  const inspect = useCallback(async () => {
    const id = ++revision.current;
    try {
      if (backend === 'adb') {
        const current = await adbControl?.getAdbStatus();
        if (id === revision.current) setStatus(current ?? {state:'unsupported',message:'这个安装包没有 ADB 通道。'});
      } else {
        const enabled = await deviceControl?.isAccessibilityEnabled();
        if (id === revision.current) setAccess(!!enabled);
      }
    } catch {
      if (id === revision.current) setNotice('暂时无法读取手机操控状态，可以再检查一次。');
    }
  }, [backend]);
  useEffect(() => {
    setNotice(''); void inspect();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void inspect(); });
    return () => { revision.current++; subscription.remove(); };
  },[inspect]);
  async function perform(action: () => Promise<unknown>) {
    setBusy(true); setNotice('');
    try { await action(); }
    catch (error) { setNotice(error instanceof Error ? error.message : '操作未完成。'); }
    finally { setBusy(false); }
  }
  if (!deviceControl) return <View style={s.content}><Text>手机操控设置在安卓安装包中可用。</Text></View>;
  return <ScrollView contentContainerStyle={s.content}>
    <Text variant="titleMedium">聊天任务的操控方式</Text>
    <SegmentedButtons value={backend} onValueChange={value=>{if (value !== backend) void perform(()=>onChange(value as PhoneBackend));}}
      buttons={[{value:'accessibility',label:'无障碍',disabled:busy},{value:'adb',label:'ADB · Shizuku',disabled:busy}]} />
    <View style={s.card}>
      <Text variant="titleLarge">{backend === 'adb' ? 'ADB · Shizuku' : '安卓无障碍'}</Text>
      {backend === 'adb' ? <>
        <Text variant="bodyMedium" style={s.copy}>通过本机以 ADB 启动的 Shizuku 读取前台控件、点击和滚动。返回 Ada 会停止本次 ADB 操作。</Text>
        <Text variant="titleSmall" accessibilityLiveRegion="polite">{status?.message ?? '正在检查 Shizuku…'}</Text>
        {status?.state !== 'ready' && <Text style={s.copy}>在本机安装 Shizuku。安卓 11 及以上可在 Shizuku 中按「通过无线调试启动」配对并启动服务。较早的安卓版本可以用电脑通过 USB 调试启动。回到这里授权 Ada。</Text>}
        <View style={s.actions}>
          {status?.state === 'unauthorized' && <Button mode="contained" disabled={busy} onPress={()=>void perform(async()=>{
            const next = await adbControl?.requestAdbPermission();
            if (next) setStatus(next);
          })}>授权 Ada 使用 Shizuku</Button>}
          {status?.state !== 'ready' && <Button disabled={busy} onPress={()=>void perform(()=>Linking.openURL('https://shizuku.rikka.app/zh-hans/guide/setup/'))}>Shizuku 官方指南</Button>}
          <Button disabled={busy} onPress={()=>void perform(inspect)}>检查连接</Button>
        </View>
      </> : <>
        <Text variant="bodyMedium" style={s.copy}>Ada 根据当前页面查找按钮、列表和可填写的字段。每个任务会先显示目标应用，确认后才开始操作。</Text>
        <Text variant="titleSmall" accessibilityLiveRegion="polite">{access === null ? '正在检查服务…' : access ? '无障碍服务已开启' : '无障碍服务尚未开启'}</Text>
        <View style={s.actions}><Button mode="contained-tonal" disabled={busy} onPress={()=>void perform(async()=>{await deviceControl?.openAccessibilitySettings();})}>打开无障碍设置</Button></View>
      </>}
    </View>
    {notice ? <Text accessibilityLiveRegion="polite" style={s.copy}>{notice}</Text> : null}
  </ScrollView>;
}
const s=StyleSheet.create({
  content:{padding:20,gap:16},card:{backgroundColor:colors.white,borderRadius:20,padding:20,gap:14},
  copy:{color:colors.body,lineHeight:22},actions:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:4},
});
