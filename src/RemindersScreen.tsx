import React from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, List, Text } from 'react-native-paper';
import type { ReminderRecord } from './secretaryReminders';
import { colors, materialIcon } from './theme';

export function reminderDate(timestamp: number, now = new Date()) {
  const day = new Date(timestamp);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = day.toDateString() === now.toDateString() ? '今天' :
    day.toDateString() === tomorrow.toDateString() ? '明天' :
    (day.getFullYear() === now.getFullYear() ? '' : day.getFullYear()+'年') + (day.getMonth()+1) + '月' + day.getDate() + '日';
  return date + ' ' + String(day.getHours()).padStart(2,'0') + ':' + String(day.getMinutes()).padStart(2,'0');
}

type Props = {
  records: ReminderRecord[] | null;
  error: string;
  retry: () => void;
  chatExists: (id: string) => boolean;
  onOpenChat: (id: string) => void;
};
export default function RemindersScreen({records, error, retry, chatExists, onOpenChat}: Props) {
  if (error || !records || !records.length) return <View style={s.empty}>
    <List.Icon icon={materialIcon('notifications-none')} color={colors.muted}/>
    <Text variant="titleMedium">{error || (records ? '还没有提醒' : '正在读取提醒…')}</Text>
    {error ? <Button onPress={retry}>重新读取</Button> : records && <Text style={s.hint}>在聊天里告诉 Ada，要在什么时候提醒你做什么。</Text>}
  </View>;
  const upcoming = records.filter(r=>r.status === 'scheduled').sort((a,b)=>a.dueAt-b.dueAt);
  const past = records.filter(r=>r.status !== 'scheduled').sort((a,b)=>b.dueAt-a.dueAt);
  function group(title: string, items: ReminderRecord[]) {
    if (!items.length) return null;
    return <List.Section title={title} titleStyle={s.section}>
      <View style={s.group}>{items.map(r=>{
        const hasChat = chatExists(r.sourceChatId);
        const state = r.status === 'delivered' ? '已通知' : r.status === 'missed' ? '未送达' :
          r.dueAt <= Date.now() ? '等待系统投递' : '';
        return <List.Item key={r.id} title={r.title} titleNumberOfLines={2}
          description={[reminderDate(r.dueAt),state].filter(Boolean).join(' · ')}
          left={props=><List.Icon {...props} icon={materialIcon(r.status === 'scheduled' ? 'schedule' : 'notifications-none')} />}
          right={hasChat ? props=><List.Icon {...props} icon={materialIcon('chevron-right')} /> : undefined}
          onPress={hasChat ? ()=>onOpenChat(r.sourceChatId) : undefined}/>;
      })}</View>
    </List.Section>;
  }
  return <ScrollView contentContainerStyle={s.content}>
    {group('待提醒',upcoming)}{group('过去的提醒',past)}
  </ScrollView>;
}
const s=StyleSheet.create({
  empty:{padding:24, alignItems:'center', justifyContent:'center', gap:12, flex:1},
  hint:{color:colors.muted,textAlign:'center'},content:{padding:16},section:{color:colors.body},
  group:{backgroundColor:colors.white,borderRadius:20,overflow:'hidden'},
});
