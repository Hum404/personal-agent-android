import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AGENTS, BUILTIN_SKILLS, getAgent, getAgents, getSkill, getSkills, isCustomAgent,
  isCustomSkill, offerSkillSetup, runOfflineSkill,
} from '../src/agentSkills.ts';

test('profiles have distinct instructions and refer to available skills', () => {
  assert.deepEqual(AGENTS.map(agent => agent.name), ['Ada', '日程规划师', '写作搭档']);
  assert.equal(getAgent().id, 'ada');
  assert.equal(getAgent('removed-agent').id, 'ada');
  assert.equal(getAgent('planner').name, '日程规划师');
  assert.equal(new Set(AGENTS.map(agent => agent.instructions)).size, AGENTS.length);
  for (const profile of AGENTS) for (const id of profile.skillIds) assert.ok(getSkill(id));
  assert.deepEqual(BUILTIN_SKILLS.map(skill => skill.name), ['整理清单', '字数统计', '提炼摘要', '润色改写']);
});

const instructions = '  保留原本的措辞。\n  简短回答。  ';
const customSkill = { id: 'legacy/技能:一', name: '  我的技能  ', instructions };
const customAgent = { ...customSkill, id: 'custom-agent-旅行', name: '  旅行搭档  ' };

test('custom definitions have stable IDs, clean display text, and model-only skills', () => {
  assert.equal(isCustomAgent(customAgent), true);
  assert.equal(isCustomSkill(customSkill), true);
  const skills = getSkills([customSkill, { ...customSkill, name: 'duplicate' }]);
  const profile = getAgent(customAgent.id, [customAgent, { ...customAgent, name: 'duplicate' }]);
  assert.equal(skills.length, BUILTIN_SKILLS.length + 1);
  assert.deepEqual(getSkill(customSkill.id, [customSkill]), skills.at(-1));
  assert.equal(skills.at(-1).name, '我的技能');
  assert.equal(skills.at(-1).kind, 'model');
  assert.equal(skills.at(-1).description, '保留原本的措辞。 简短回答。');
  assert.equal(profile.instructions, instructions.trim());
  assert.equal(profile.name, '旅行搭档');
  assert.deepEqual(profile.skillIds, BUILTIN_SKILLS.map(skill => skill.id));
  assert.equal(getAgents([customAgent, customAgent]).length, AGENTS.length + 1);
  assert.equal(getAgent(customAgent.id).id, 'ada');
  assert.equal(getSkill(customSkill.id), undefined);
});

test('invalid persistence and colliding IDs cannot shadow builtin entries', () => {
  for (const value of [null, {}, [], 3, { ...customSkill, name: ' ' }, { ...customSkill, instructions: [] },
    { ...customSkill, name: 'a'.repeat(33) }, { ...customSkill, instructions: 'a'.repeat(1201) },
    { ...customSkill, id: ' ' }, { ...customSkill, id: 'a\u0000b' }]) {
    assert.equal(isCustomSkill(value), false);
    assert.equal(isCustomAgent(value), false);
  }
  for (const id of ['ada', 'planner', 'writer', 'custom-agent-', 'custom-agent-  ']) {
    assert.equal(isCustomAgent({ ...customAgent, id }), false);
  }
  const colliding = { ...customSkill, id: 'stats' };
  assert.equal(isCustomSkill(colliding), false);
  assert.equal(isCustomSkill({ ...customSkill, id: ' stats ' }), false);
  assert.equal(getSkill('stats', [colliding]).kind, 'offline');
  assert.deepEqual(getAgents([{ ...customAgent, id: 'writer' }, null]), AGENTS);
  assert.deepEqual(getSkills(null), BUILTIN_SKILLS);
  assert.ok(isCustomSkill({ ...customSkill, name: '文'.repeat(32), instructions: '文'.repeat(1200) }));
  assert.ok(isCustomAgent({ ...customAgent, name: '文'.repeat(32), instructions: '文'.repeat(1200) }));
});

test('checklist preserves input ordering, status, punctuation and repeated tasks', () => {
  const run = text => runOfflineSkill(getSkill('checklist'), text);
  assert.equal(run(' 请帮我把以下事项整理成清单：买菜、买面包、打电话。'), '☐ 买菜\n☐ 买面包\n☐ 打电话。');
  assert.equal(run('1. 买 1.5 L 水。\r\n\r\n- [x] 取快递！\r\n☐ 回家，喂猫\n3、回家，喂猫'),
    '☐ 买 1.5 L 水。\n☑ 取快递！\n☐ 回家，喂猫\n☐ 回家，喂猫');
  assert.equal(run('预留 1,500 元，查“明天，几点”；看书（第一、二章）'), '☐ 预留 1,500 元\n☐ 查“明天，几点”\n☐ 看书（第一、二章）');
  assert.equal(run('1、完成报告。'), '☐ 完成报告。');
  assert.equal(run('1、买水 2、买书'), '☐ 买水\n☐ 买书');
  assert.equal(run('1.5 L 水'), '☐ 1.5 L 水');
  assert.equal(run('打开时钟'), '☐ 打开时钟');
  assert.match(run('  \n - [ ] \n'), /请输入/);
});

test('stats count ideographs, English words, non-space Unicode code points and nonempty lines', () => {
  const run = text => runOfflineSkill(getSkill('stats'), text);
  assert.equal(run('你好 Ada!\n𠮷🙂  cafe\u0301 co-op don’t\r\n \n A/B '),
    '汉字 3 个\n英文单词 6 个\n字符（不含空白）26 个\n非空行 3 行');
  assert.equal(run('かナ한글 123'), '汉字 0 个\n英文单词 0 个\n字符（不含空白）7 个\n非空行 1 行');
  assert.match(run('\t\n'), /请输入/);
});

test('model skills and personal instructions cannot execute an offline operation', () => {
  for (const skill of [getSkill('summarize'), getSkill('rewrite'), getSkill(customSkill.id, [customSkill])]) {
    assert.equal(runOfflineSkill(skill, '打开设置'), null);
    assert.ok(offerSkillSetup(skill).includes(skill.name));
    assert.ok(offerSkillSetup(skill).includes('模型设置'));
  }
  assert.equal(runOfflineSkill({ ...getSkill('stats'), kind: 'model' }, 'hello'), null);
  assert.equal(offerSkillSetup(getSkill('stats')), '请输入要统计的文字。');
});
