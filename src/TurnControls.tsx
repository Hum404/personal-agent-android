import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { canResume, asksToContinue, asksWhyStopped } from './chatContinuation';
import type { ChatTask } from './chatTaskTypes';
import type { PhoneDecision } from './chatPhoneTurn';
import { colors } from './theme';

type Props = { task: ChatTask; decide: (d: PhoneDecision) => void; settings: () => void; resume: () => void };
export function TurnControls({ task, decide, settings, resume }: Props) {
  const [showAll, setShowAll] = React.useState(false);
  const pending = task.status === 'awaiting' ? task.pending : undefined;
  if (!pending) {
    if (!canResume(task) || asksToContinue(task.prompt) || asksWhyStopped(task.prompt)) return null;
    return <Button compact style={s.left} onPress={resume}>接着这项任务</Button>;
  }
  return <View style={s.card}>
    <Text style={s.title}>{pending.kind === 'choose' ? '选择应用' : pending.app.label}</Text>
    <Text style={s.body}>{pending.message}</Text>
    <View style={s.row}>
      {pending.kind === 'choose' && pending.candidates.slice(0,showAll ? undefined : 6).map(app => <Button mode="outlined" key={app.packageName}
        accessibilityLabel={app.label + ' ' + app.packageName} onPress={() => decide({kind:'choose',app:app.packageName})}>{pending.candidates.filter(a => a.label === app.label).length > 1 ? app.label + ' · ' + app.packageName : app.label}</Button>)}
      {pending.kind === 'choose' && pending.candidates.length > 6 && !showAll && <Button compact onPress={() => setShowAll(true)}>更多应用</Button>}
      {pending.kind === 'permission' && <><Button compact mode="contained-tonal" onPress={settings}>{pending.backend === 'adb' ? '打开手机操控设置' : '打开无障碍设置'}</Button>
        <Button compact onPress={() => decide({kind:'refresh'})}>{pending.backend === 'adb' ? '重新检查' : '我已开启'}</Button></>}
      {pending.kind === 'approval' && pending.offerResumeVisible && <Button compact mode="contained"
        onPress={() => decide({kind:'approveVisible'})}>从上次页面继续</Button>}
      {pending.kind === 'approval' && <Button compact mode={pending.offerResumeVisible ? 'outlined' : 'contained'} onPress={() => decide({kind:'approve'})}>{pending.offerResumeVisible ? '重新打开应用' : '允许这次操作'}</Button>}
      <Button compact onPress={() => decide({kind:'decline'})}>取消</Button>
    </View>
  </View>;
}
const s=StyleSheet.create({
  card:{alignSelf:'stretch',padding:12,borderRadius:16,gap:7,backgroundColor:'#EBF1FA'},
  title:{fontSize:15,fontWeight:'600',color:colors.ink},body:{fontSize:14,lineHeight:21,color:colors.body},
  row:{flexDirection:'row',alignItems:'center',flexWrap:'wrap',gap:4},left:{alignSelf:'flex-start'},
});
