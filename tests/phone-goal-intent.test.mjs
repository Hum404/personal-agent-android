import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNavigationGoal } from '../src/phoneGoalPolicy.ts';
import { phoneGoalRequest, resolvePhoneGoalRequest } from '../src/phoneGoalIntent.ts';

test('natural per-app destinations reach the task editor without prescribing steps', () => {
  for (const [prompt, app] of [
    ['找到读书里的书架', '读书'], ['打开音乐的歌单', '音乐'], ['在时钟里启动秒表', '时钟'], ['打开时钟并启动秒表', '时钟'], ['暂停秒表', '时钟'], ['帮我在时钟里找到秒表', '时钟'], ['去时钟的秒表页', '时钟'], ['打开时钟的秒表', '时钟'],
    ['请打开音乐，找到收藏页', '音乐'], ['把文件管理切换到最近使用', '文件管理'],
    ['在图书馆应用里查看分类', '图书馆'], ['Open the stopwatch in Clock', 'Clock'],
  ]) {
    assert.deepEqual(phoneGoalRequest(prompt), { goal: prompt, app }, prompt);
    assert.ok(parseNavigationGoal(prompt, app), prompt);
  }
  assert.deepEqual(phoneGoalRequest('手机 Agent：在相册里打开分类'), {goal:'在相册里打开分类',app:'相册'});
  assert.deepEqual(phoneGoalRequest('直接操控手机'), {goal:''});
});

test('keep ordinary chat, direct tools and deliberate manual steps on existing routes', () => {
  for (const prompt of ['在地图里搜索上海博物馆','东京现在几点','明天下午三点安排读书会','打开时钟，点击秒表','为什么要在时钟里找秒表？','打开计算器','帮我润色这段文章']) {
    assert.equal(phoneGoalRequest(prompt), null, prompt);
  }
});

test('route a named application and a free-form task to the confirmation screen', () => {
  for (const [goal, app] of [
    ['在计算器里算出 7 × 8 并显示结果', '计算器'],
    ['请用计算器算一下 39 加 26', '计算器'],
    ['在绘图应用里把视图放大一级', '绘图'],
    ['在阅读器里将字号调到大号', '阅读器'],
    ['打开画板，展开工具栏', '画板'],
    ['In the Puzzle app, rotate the tile twice', 'Puzzle'],
  ]) assert.deepEqual(phoneGoalRequest(goal), { goal, app });
  assert.equal(phoneGoalRequest('在家里怎么学习画画？'), null);
});

test('unknown task wording can use a unique installed app label', async () => {
  const goal = '在画板里给线条加粗一级';
  const apps = async () => [{label:'画板'}];
  assert.deepEqual(await resolvePhoneGoalRequest(goal, apps), {goal, app:'画板'});
  assert.equal(await resolvePhoneGoalRequest(goal, async () => []), null);
  assert.equal(await resolvePhoneGoalRequest(goal, async () => [{label:'画板'}, {label:'画板'}]), null);
  assert.equal(await resolvePhoneGoalRequest('在画板里怎么画圆？', apps), null);
  assert.equal(await resolvePhoneGoalRequest('在画板里画圆，然后点击保存', apps), null);
});
