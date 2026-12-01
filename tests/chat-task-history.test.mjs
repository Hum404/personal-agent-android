import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isChatDraft, restoreConversation } from '../src/chatTaskTypes.ts';

const app = { label: '时钟', packageName: 'com.android.deskclock' };
const goal = '在时钟里启动秒表';
const approval = { kind: 'approval', goal, app, modelName: null, message: '开始操控时钟？' };
const completed = { id: 'calc', name: '计算', status: 'completed', summary: '1000' };
const running = { id: 'clock', name: '操作时钟', status: 'running', summary: '正在读取' };
const receipt = task => ({ id: 'answer', role: 'assistant', text: '', task });
const chat = messages => ({ id: 'chat', title: '周末计划', updatedAt: 42, agentId: 'ada', messages });

test('cold launch interrupts live work and keeps completed evidence and local workspace', () => {
  const task = { prompt: goal, status: 'running', steps: [completed, running], pending: approval };
  const workspace = { checklist: ['带水', '预算 1000'], lastPhoneApp: app, lastPhoneGoal: goal };
  const live = { ...chat([receipt(task)]), workspace };
  const restored = restoreConversation(JSON.parse(JSON.stringify(live)));
  assert.deepEqual(restored.workspace, workspace);
  assert.deepEqual(restored.messages[0].task, {
    prompt: goal, status: 'interrupted', steps: [completed, { ...running, status: 'interrupted' }],
  });
  assert.deepEqual(restoreConversation(restored), restored);
  assert.equal(live.messages[0].task.status, 'running');
  assert.equal(live.messages[0].task.steps[1].status, 'running');
});

test('awaiting tasks retain the exact pending scope instead of a previous decision', () => {
  for (const pending of [
    approval,
    { ...approval, kind: 'permission' },
    { ...approval, modelName: '服务商 · 模型' },
    { kind: 'choose', goal, candidates: [app], message: '请选择一个应用' },
  ]) {
    const task = { prompt: '帮我计时', status: 'awaiting', steps: [completed], pending };
    const raw = { ...task, pending: { ...pending, approved: true, accessToken: 'unused' } };
    assert.deepEqual(restoreConversation(chat([receipt(raw)])).messages[0].task, task);
  }
  const question = { prompt: goal, status: 'awaiting', steps: [] };
  assert.deepEqual(restoreConversation(chat([receipt(question)])).messages[0].task, question);
});

test('each conversation keeps the exact edited draft and revision across reload', () => {
  const workspace = { checklist: ['带水'], lastPhoneApp: app, lastPhoneGoal: goal };
  const draft = { title: '外出计划', body: '第一天\n\n  参观博物馆。\n', revision: 2 };
  const saved = { ...chat([]), workspace: { ...workspace, draft } };
  assert.deepEqual(restoreConversation(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(restoreConversation({ ...chat([]), workspace }).workspace, workspace);
  assert.equal(isChatDraft({ title: '题'.repeat(80), body: '文'.repeat(16000), revision: 1 }), true);
  for (const invalid of [{ title: '题'.repeat(81) }, { body: '文'.repeat(16001) },
    { revision: 0 }, { revision: 2.5 }, { revision: Infinity }, { revision: '2' }]) {
    const invalidDraft = { ...draft, ...invalid };
    assert.equal(isChatDraft(invalidDraft), false);
    assert.deepEqual(restoreConversation({ ...saved, workspace: { ...workspace, draft: invalidDraft } }).workspace, workspace);
  }
});

test('invalid stored control scopes stop at restore without affecting readable messages', () => {
  for (const pending of [
    { ...approval, app: { ...app, packageName: 'wrong/package' } },
    { ...approval, goal: 'a'.repeat(181) },
    { ...approval, modelName: {} },
    { kind: 'choose', goal, message: '请选择', candidates: [null] },
    { ...approval, kind: 'approved' },
  ]) {
    const msg = receipt({ prompt: goal, status: 'awaiting', pending, steps: [completed] });
    const [result] = restoreConversation(chat([msg])).messages;
    assert.deepEqual(result.task, { prompt: goal, status: 'interrupted', steps: [completed] });
  }
  const malformedMsg = { ...receipt({}), text: '先前的答复' };
  const conv = { ...chat([malformedMsg]), workspace: { checklist: ['带水', null], lastPhoneGoal: '无应用' } };
  const restored = restoreConversation(conv);
  assert.deepEqual(restored.messages, [{ id: 'answer', role: 'assistant', text: '先前的答复' }]);
  assert.deepEqual(restored.workspace, { checklist: ['带水'] });
});

test('older chats keep their roles, skill attributions and historical action outcomes', () => {
  const action = { type: 'calendar', title: '阅读', start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z' };
  const user = { id: 'before', role: 'user', text: '帮我安排阅读时间', agentId: 'planner', agentName: '日程规划师' };
  const saved = { id: 'old', role: 'assistant', text: '已打开草稿', action, actionStatus: 'done', skillName: '安排日程' };
  const restored = restoreConversation(chat([user, saved]));
  assert.deepEqual(restored, chat([user, { ...saved, actionStatus: 'draftOpened' }]));
  assert.equal(restoreConversation({ messages: [] }), null);
});
