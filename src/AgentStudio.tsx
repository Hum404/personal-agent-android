import React, { useLayoutEffect, useRef, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Button, IconButton, Text, TextInput, TouchableRipple } from 'react-native-paper';
import { AGENTS, BUILTIN_SKILLS, getAgents, getSkills, type AgentId, type AgentProfile, type CustomAgent, type CustomSkill, type SkillDefinition } from './agentSkills';
import { colors as c, materialIcon, type Glyph } from './theme';

import { StudioSheet, StudioPages, StudioTabs, type StudioTab } from './StudioSheet';
import { useReducedMotion } from './motion';

type Tab = StudioTab;
type InputHandle = React.ComponentRef<typeof TextInput>;

type Props = {
  visible: boolean;
  initialTab: Tab;
  agentId: AgentId;
  customAgents: CustomAgent[];
  customSkills: CustomSkill[];
  onSelectAgent: (id: AgentId) => void;
  onSelectSkill: (skill: SkillDefinition) => void;
  onSaveCustom: (skill: CustomSkill) => Promise<void>;
  onDeleteCustom: (id: string) => Promise<void>;
  onSaveAgent: (value: CustomAgent) => Promise<void>;
  onDeleteAgent: (id: AgentId) => Promise<void>;
  onDismiss: () => void;
  onPhoneGoal?: () => void;
};

type Editor = { name: string; instructions: string; existing: boolean; confirmDelete: boolean } & (
  { kind: 'agent'; id: CustomAgent['id'] } | { kind: 'skill'; id: string }
);

const agentColors: Record<'ada' | 'planner' | 'writer', { tint: string; ink: string }> = {
  ada: { tint: '#D3E3FD', ink: '#174EA6' },
  planner: { tint: '#CEE9DA', ink: '#146C43' },
  writer: { tint: '#E8DEFA', ink: '#68499A' },
};
const builtinIds = new Set(BUILTIN_SKILLS.map((skill) => skill.id));

function glyph(name: string, fallback: Glyph): Glyph {
  return Object.prototype.hasOwnProperty.call(MaterialIcons.glyphMap, name) ? name as Glyph : fallback;
}

export function AgentStudio(props: Props) {
  const reduced = useReducedMotion();
  const backRef = useRef<() => void>(() => {});
  return <StudioSheet visible={props.visible} reduced={reduced} onBack={() => backRef.current()}
    renderPanel={session => <StudioPanel key={session} {...props} reduced={reduced} backRef={backRef} />} />;
}

function StudioPanel({ initialTab, agentId, customAgents, customSkills, onSelectAgent, onSelectSkill,
  onSaveCustom, onDeleteCustom, onSaveAgent, onDeleteAgent, onDismiss, onPhoneGoal, reduced, backRef, visible }: Props & { reduced: boolean; backRef: React.RefObject<() => void> }) {
  const { width, fontScale } = useWindowDimensions();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const exiting = useRef(false);
  const instructionInput = useRef<InputHandle>(null);
  const mounted = useRef(true);
  const compact = width < 360 || fontScale > 1.2;
  const personal = getSkills(customSkills).filter(skill => !builtinIds.has(skill.id));
  const personalAgents = getAgents(customAgents).filter(agent => agent.id.startsWith('custom-agent-'));
  const label = editor?.kind === 'agent' ? '角色' : '技能';

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function back() {
    if (lock.current || exiting.current || !visible) return;
    Keyboard.dismiss();
    setError('');
    if (editor?.confirmDelete) setEditor({ ...editor, confirmDelete: false });
    else if (editor) setEditor(null);
    else completeSelection(onDismiss);
  }

  // Both escape/back and outside taps return one level before dismissing the sheet.
  useLayoutEffect(() => { backRef.current = back; });

  function completeSelection(callback: () => void) {
    if (exiting.current || lock.current || !visible) return;
    exiting.current = true;
    Keyboard.dismiss();
    callback();
  }

  function openEditor(kind: 'agent' | 'skill', id?: string) {
    Keyboard.dismiss();
    setError('');
    const suffix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 11);
    if (kind === 'agent') {
      const item = customAgents.find(agent => agent.id === id);
      setEditor({ kind, existing: !!item, confirmDelete: false, id: item?.id ?? `custom-agent-${suffix}`,
        name: item?.name ?? '', instructions: item?.instructions ?? '' });
    } else {
      const item = customSkills.find(skill => skill.id === id);
      setEditor({ kind, existing: !!item, confirmDelete: false, id: item?.id ?? `custom-skill-${suffix}`,
        name: item?.name ?? '', instructions: item?.instructions ?? '' });
    }
  }

  function changeField(field: 'name' | 'instructions', value: string) {
    setError('');
    setEditor(old => old ? { ...old, [field]: value } : old);
  }

  async function commit() {
    if (!editor || lock.current) return;
    const { name, instructions } = editor;
    if (!editor.confirmDelete && (!name.trim() || !instructions.trim())) {
      setError('请填写' + label + (name.trim() ? '指令。' : '名称。'));
      return;
    }
    if (!editor.confirmDelete && (name.trim().length > 32 || instructions.trim().length > 1200)) {
      setError('名称最多 32 个字符，指令最多 1200 个字符。');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    Keyboard.dismiss();
    try {
      const fields = { name: name.trim(), instructions: instructions.trim() };
      if (editor.kind === 'agent') {
        if (editor.confirmDelete) await onDeleteAgent(editor.id);
        else await onSaveAgent({ id: editor.id, ...fields });
      } else {
        if (editor.confirmDelete) await onDeleteCustom(editor.id);
        else await onSaveCustom({ id: editor.id, ...fields });
      }
      if (mounted.current) setEditor(null);
    } catch {
      if (mounted.current) setError((editor.confirmDelete ? '未能删除' : '未能保存') + label + '，请重试。');
    } finally {
      lock.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function skillRow(skill: SkillDefinition, editable: boolean) {
    return (
      <View key={skill.id} style={s.skillRow}>
        <TouchableRipple style={s.skillSelect} accessibilityRole="button" accessibilityLabel={'使用技能 ' + skill.name}
          onPress={() => completeSelection(() => onSelectSkill(skill))}>
          <View style={s.rowInner}>
            {!compact && <MaterialIcons name={glyph(skill.icon, 'bookmark-border')} size={21} color={c.blue} accessible={false} />}
            <View style={s.details}>
              <Text style={s.name}>{skill.name}</Text>
              <Text style={s.summary} numberOfLines={2}>{editable ? skill.instructions : skill.description}</Text>
            </View>
            {!editable && <MaterialIcons name="chevron-right" size={18} color={c.muted} accessible={false} />}
          </View>
        </TouchableRipple>
        {editable && (
          <IconButton icon={materialIcon('edit')} iconColor={c.muted} size={19} style={s.editIcon}
            accessibilityLabel={'编辑技能 ' + skill.name} onPress={() => openEditor('skill', skill.id)} />
        )}
      </View>
    );
  }

  function agentRow(agent: AgentProfile, editable: boolean) {
    const selected = agent.id === agentId;
    const color = agent.id === 'ada' || agent.id === 'planner' || agent.id === 'writer'
      ? agentColors[agent.id] : { tint: '#D9E9F3', ink: '#32647D' };
    return (
      <View key={agent.id} style={[s.agent, selected && s.selected]}>
        <TouchableRipple onPress={() => completeSelection(() => onSelectAgent(agent.id))} style={s.agentSelect}
          accessibilityRole="radio" accessibilityState={{ checked: selected }} accessibilityLabel={'切换到 ' + agent.name}
          accessibilityHint={agent.description}>
          <View style={s.rowInner}>
            {(!compact || !editable) && <View style={[s.disc, { backgroundColor: color.tint }]}>
              <MaterialIcons name={glyph(agent.icon, 'auto-awesome')} color={color.ink} size={21} accessible={false} />
            </View>}
            <View style={s.details}>
              <Text style={s.name}>{agent.name}</Text>
              <Text style={s.summary} numberOfLines={editable ? 2 : undefined}>{editable ? agent.instructions : agent.description}</Text>
            </View>
            <MaterialIcons name={selected ? 'radio-button-checked' : 'radio-button-unchecked'}
              color={selected ? c.blue : c.muted} size={19} accessible={false} />
          </View>
        </TouchableRipple>
        {editable && <IconButton icon={materialIcon('edit')} iconColor={c.muted} size={19} style={s.editIcon}
          accessibilityLabel={'编辑角色 ' + agent.name} onPress={() => openEditor('agent', agent.id)} />}
      </View>
    );
  }

  const heading = editor ? (editor.confirmDelete ? '删除' : editor.existing ? '编辑' : '新建') + label + (editor.confirmDelete ? '？' : '') : 'Agent 与技能';
  const fieldLabel = editor?.kind === 'agent' ? '角色' : '技能';
  return (
    <>
        <View style={s.header}>
          {editor && <IconButton icon={materialIcon('arrow-back')} size={21} accessibilityLabel="返回" disabled={busy} onPress={back} />}
          <Text accessibilityRole="header" style={s.heading}>{heading}</Text>
          {!editor && <IconButton icon={materialIcon('close')} size={21} accessibilityLabel="关闭" onPress={back} />}
        </View>
        {!editor && <StudioTabs tab={tab} onChange={setTab} reduced={reduced} />}
        <StudioPages page={editor ? editor.id + (editor.confirmDelete ? '/delete' : '/edit') : tab}
          rank={editor ? (editor.confirmDelete ? 3 : 2) : (tab === 'agents' ? 0 : 1)} reduced={reduced}>
          <ScrollView key={editor ? editor.id + String(editor.confirmDelete) : tab} keyboardShouldPersistTaps="handled"
            style={s.scroll} contentContainerStyle={[s.list, compact && s.listCompact]} showsVerticalScrollIndicator>
            {editor ? (
              editor.confirmDelete ? (
                <Text style={s.body}>要删除「{(editor.kind === 'agent' ? customAgents : customSkills).find(item => item.id === editor.id)?.name ?? editor.name}」吗？</Text>
              ) : (
                <>
                  <TextInput mode="outlined" label={fieldLabel + '名称'} accessibilityLabel={fieldLabel + '名称'}
                    maxLength={32} editable={!busy} value={editor.name} onChangeText={v => changeField('name', v)}
                    style={s.input} returnKeyType="next" blurOnSubmit={false} onSubmitEditing={() => instructionInput.current?.focus()} autoCorrect={false} />
                  <TextInput ref={(node: InputHandle | null) => { instructionInput.current = node; }} mode="outlined"
                    label={fieldLabel + '指令'} accessibilityLabel={fieldLabel + '指令'} multiline
                    maxLength={1200} editable={!busy} value={editor.instructions} onChangeText={v => changeField('instructions', v)}
                    placeholder={editor.kind === 'agent' ? '例如：作为我的写作教练，先问清读者是谁，再给修改建议。' : '例如：把我提供的笔记整理成三条要点。'} style={[s.input, s.instructions]} />
                  <Text style={s.hint}>{editor.kind === 'agent' ? '选用此角色后，已连接的模型会按照这些指令回复。' : '使用此技能时，指令和你填写的内容会一起发送给已连接的模型。'}</Text>
                  {editor.existing && <Button compact icon={materialIcon('delete-outline')} textColor="#B3261E"
                    accessibilityLabel={'删除' + label} style={s.left} disabled={busy}
                    onPress={() => { Keyboard.dismiss(); setError(''); setEditor({ ...editor, confirmDelete: true }); }}>{'删除' + label}</Button>}
                </>
              )
            ) : tab === 'agents' ? (
              <>
                {onPhoneGoal && (
                  <TouchableRipple accessibilityRole="button" accessibilityLabel="手机 Agent"
                    accessibilityHint="选择应用并设置目标" rippleColor="#C4D9F8" style={s.phoneEntry}
                    onPress={() => completeSelection(onPhoneGoal)}>
                    <View style={s.rowInner}>
                      <MaterialIcons name="touch-app" color="#17579F" size={24} accessible={false} />
                      <View style={s.details}>
                        <Text style={s.phoneName}>手机 Agent</Text>
                        <Text style={s.summary}>在选定的应用里，根据你的目标逐步操作。</Text>
                      </View>
                      <MaterialIcons name="arrow-forward" color="#17579F" size={20} accessible={false} />
                    </View>
                  </TouchableRipple>
                )}
                <View style={s.sectionHeader}>
                  <Text accessibilityRole="header" style={s.sectionTitle}>对话角色</Text>
                  <Button compact icon={materialIcon('add')} accessibilityLabel="新建角色" onPress={() => openEditor('agent')}>新建角色</Button>
                </View>
                {AGENTS.map(agent => agentRow(agent, false))}
                {personalAgents.map(agent => agentRow(agent, true))}
              </>
            ) : (
              <>
                <View style={s.sectionHeader}>
                  <Text accessibilityRole="header" style={s.sectionTitle}>个人技能</Text>
                  <Button compact icon={materialIcon('add')} accessibilityLabel="新建技能" onPress={() => openEditor('skill')}>新建技能</Button>
                </View>
                {personal.length ? personal.map(skill => skillRow(skill, true)) :
                  <Text style={s.hint}>将常用指令存为技能，下次聊天时可以直接选用。</Text>}
                <Text accessibilityRole="header" style={[s.sectionTitle, s.builtins]}>内置技能</Text>
                {BUILTIN_SKILLS.map(skill => skillRow(skill, false))}
              </>
            )}
            {!!error && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={s.error}>{error}</Text>}
          </ScrollView>
        </StudioPages>
        {editor && (
          <View style={s.actions}>
            <Button disabled={busy} accessibilityLabel="取消" onPress={back}>取消</Button>
            <Button mode="contained" loading={busy} disabled={busy} accessibilityLabel={editor.confirmDelete ? '确认删除' : '保存' + label}
              buttonColor={editor.confirmDelete ? '#B3261E' : c.blue} onPress={commit}>
              {editor.confirmDelete ? '确认删除' : '保存' + label}
            </Button>
          </View>
        )}
    </>
  );
}

export default AgentStudio;

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 22, paddingRight: 13, marginBottom: 2, minHeight: 48 },
  heading: { flex: 1, color: c.ink, fontSize: 23, lineHeight: 31, fontWeight: '500' },
  scroll: { flex: 1, minHeight: 0 },
  list: { paddingTop: 6, paddingBottom: 18, gap: 7, paddingHorizontal: 20 },
  listCompact: { paddingHorizontal: 14 },
  rowInner: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  details: { flex: 1, minWidth: 0 },
  agent: { flexDirection: 'row', alignItems: 'center', backgroundColor: c.white, borderRadius: 16, borderWidth: 1, borderColor: '#E0E5EB' },
  agentSelect: { flex: 1, minWidth: 0, padding: 12, borderRadius: 16 },
  selected: { backgroundColor: '#E4EEFC', borderColor: '#A4C4F4' },
  disc: { height: 36, width: 36, borderRadius: 18, justifyContent: 'center', alignItems: 'center' },
  name: { color: c.ink, fontWeight: '500', fontSize: 15, lineHeight: 21 },
  summary: { color: c.body, fontSize: 13, lineHeight: 19, marginTop: 2 },
  phoneEntry: { backgroundColor: '#DCEAFE', paddingHorizontal: 15, paddingVertical: 14, borderRadius: 18, marginBottom: 5 },
  phoneName: { color: '#13365C', fontSize: 17, lineHeight: 24, fontWeight: '600' },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 },
  sectionTitle: { color: c.body, fontSize: 14, fontWeight: '600' },
  builtins: { marginTop: 12, paddingBottom: 3 },
  skillRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, backgroundColor: c.white },
  skillSelect: { flex: 1, minWidth: 0, borderRadius: 14, paddingVertical: 9, paddingHorizontal: 12, minHeight: 50, justifyContent: 'center' },
  editIcon: { flexShrink: 0, margin: 0 },
  input: { backgroundColor: c.white, marginTop: 3 },
  instructions: { minHeight: 130, maxHeight: 210 },
  body: { color: c.ink, fontSize: 16, lineHeight: 24, marginVertical: 7 },
  hint: { color: c.muted, fontSize: 13, lineHeight: 19 },
  error: { color: '#B3261E', fontSize: 14, lineHeight: 21 },
  left: { alignSelf: 'flex-start' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap', gap: 8, paddingHorizontal: 18, paddingVertical: 6 },
});
