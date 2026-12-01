import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeChatAgentModel, runChatAgent } from '../src/chatAgent.ts';

const user = content => ({ role: 'user', content });
const assistant = content => ({ role: 'assistant', content });
const config = { baseUrl: 'https://model.example/v1', model: 'selected-model', apiKey: 'test' };

function conversation(initialNotes = []) {
  let notes = [...initialNotes];
  const messages = [];
  const writes = [];
  const events = [];
  async function turn(prompt, options = {}) {
    messages.push(user(prompt));
    const reply = await runChatAgent({
      messages: [...messages], notes: [...notes], signal: new AbortController().signal,
      async saveNotes(items) { notes = [...items]; writes.push([...notes]); },
      onStep(step) { events.push({ ...step }); },
      ...options,
    });
    messages.push(assistant(reply.text));
    return reply.text;
  }
  return { turn, messages, writes, events, notes: () => [...notes] };
}

test('a local chat calculates, saves the actual result, then appends and reads in later turns', async () => {
  const chat = conversation();
  const first = await chat.turn('算一下 125 × 8，把结果记到清单里');
  assert.match(first, /1000/);
  assert.equal(chat.notes().length, 1);
  assert.match(chat.notes()[0], /1000/);
  assert.deepEqual(chat.events.filter(event => event.status === 'completed').map(event => event.name),
    ['计算', '写入清单']);

  await chat.turn('再加一条带水');
  const listed = await chat.turn('列出来');
  assert.equal(chat.notes().length, 2);
  assert.match(listed, /1000/);
  assert.match(listed, /带水/);
  assert.equal(chat.writes.length, 2);
  assert.equal(chat.events.at(-1).name, '读取清单');

  const otherChat = conversation();
  const otherList = await otherChat.turn('查看清单');
  assert.doesNotMatch(otherList, /带水|1000/);
});

test('the selected provider can use a local result in a second tool call and see the committed outcome', async t => {
  const chat = conversation();
  let calls = 0;
  const model = makeChatAgentModel({ config });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://model.example/v1/chat/completions');
    const { model: chosen, messages } = JSON.parse(options.body);
    assert.equal(chosen, config.model);
    assert.equal(messages[0].role, 'system');
    const latest = messages.at(-1);
    let next;
    if (calls === 0) {
      assert.match(latest.content, /23/);
      next = { tool: 'calculate', input: '23 × 7' };
    } else if (calls === 1) {
      const { toolResult } = JSON.parse(latest.content);
      assert.equal(toolResult.tool, 'calculate');
      assert.equal(toolResult.status, 'ok');
      assert.match(toolResult.output, /161/);
      next = { tool: 'notes.add', input: '本次需要 161 张纸' };
    } else {
      assert.equal(calls, 2);
      const { toolResult } = JSON.parse(latest.content);
      assert.equal(toolResult.tool, 'notes.add');
      assert.equal(toolResult.status, 'ok');
      assert.deepEqual(chat.notes(), ['本次需要 161 张纸']);
      next = { type: 'final', text: '本次需要 161 张纸，已记到清单。' };
    }
    calls++;
    return Response.json({ choices: [{ message: { content: JSON.stringify(next) } }] });
  });
  const reply = await chat.turn('每组发 23 张纸，7 组一共需要几张？把需要的数量记进清单。', { model });
  assert.equal(calls, 3);
  assert.match(reply, /161/);
  const [first, second] = ['计算', '写入清单'].map(name => chat.events.filter(event => event.name === name));
  for (const events of [first, second]) {
    assert.deepEqual(events.map(event => event.status), ['running', 'completed']);
    assert.ok(events[0].id);
    assert.equal(events[0].id, events[1].id);
  }
  assert.notEqual(first[0].id, second[0].id);
});

test('repeating an append preserves the existing item; a failed write is never described as saved', async () => {
  const chat = conversation(['带水']);
  await chat.turn('往清单里加一条带水');
  assert.deepEqual(chat.notes(), ['带水']);
  const tentative = [];
  let report;
  try {
    report = await chat.turn('再加一条雨伞', {
      async saveNotes(items) { tentative.push([...items]); throw new Error('测试存储不可用'); },
    });
  } catch (error) {
    report = error.message;
  }
  assert.equal(tentative.length, 1);
  assert.match(tentative[0].join(' '), /雨伞/);
  assert.deepEqual(chat.notes(), ['带水']);
  assert.doesNotMatch(report, /(?:已保存|已记下|已添加|已加入)/);
  assert.ok(chat.events.some(event => event.status === 'failed' && event.name === '写入清单'));
});

test('a late planner answer after stop cannot execute a tool', async () => {
  const chat = conversation();
  const abort = new AbortController();
  let phoneCalls = 0;
  let modelCalls = 0;
  await assert.rejects(chat.turn('请在时钟里启动秒表', {
    signal: abort.signal,
    async model() {
      modelCalls++;
      abort.abort();
      return JSON.stringify({ tool: 'phone', app: '时钟', goal: '在时钟里启动秒表' });
    },
    async phone() { phoneCalls++; return { status: 'completed', message: '正在计时。' }; },
  }), /取消|停止|abort/i);
  assert.equal(modelCalls, 1);
  assert.equal(phoneCalls, 0);
  assert.deepEqual(chat.writes, []);
});

test('an inconclusive phone result survives an invented success message', async () => {
  const chat = conversation();
  const goal = '在时钟里启动秒表';
  let attempts = 0;
  const reply = await chat.turn(goal, {
    async model(messages) {
      if (messages.at(-1).content.includes('toolResult')) {
        return JSON.stringify({ type: 'final', text: '已经启动了秒表，现在正在计时。' });
      }
      return JSON.stringify({ tool: 'phone', app: '时钟', goal });
    },
    async phone(app, actualGoal) {
      assert.equal(app, '时钟');
      assert.equal(actualGoal, goal);
      attempts++;
      return { status: 'unverified', message: '无法核实秒表状态。' };
    },
  });
  assert.equal(attempts, 1);
  assert.match(reply, /未|无法/);
  assert.doesNotMatch(reply, /已经启动了秒表|现在正在计时/);
});

test('a model cannot start a phone task from an unrelated conversation', async () => {
  const chat = conversation();
  let calls = 0;
  const reply = await chat.turn('海为什么是蓝色的？', {
    async model() {
      return JSON.stringify({ tool: 'phone', app: '时钟', goal: '在时钟里启动秒表' });
    },
    async phone() { calls++; return { status: 'completed', message: '已核实秒表正在计时。' }; },
  });
  assert.equal(calls, 0);
  assert.doesNotMatch(reply, /已核实秒表正在计时/);
});

test('a final answer alone is not evidence that an explicitly requested action ran', async () => {
  for (const [request, claim] of [
    ['在时钟里启动秒表', '已启动秒表，正在计时。'],
    ['把带水记进清单', '已把带水记进清单。'],
  ]) {
    const chat = conversation();
    let performed = false;
    const reply = await chat.turn(request, {
      async model() { return JSON.stringify({ type: 'final', text: claim }); },
      async phone() { performed = true; return { status: 'completed', message: '已核对秒表状态。' }; },
      async saveNotes() { performed = true; },
    });
    if (!performed) assert.ok(!reply.includes(claim), request);
  }
});

test('a successful tool call can lead to a new text deliverable in the same turn', async () => {
  const chat = conversation();
  const title = '出门先看这一眼';
  const reply = await chat.turn('把带水记到清单，再给这张便签拟个标题。', {
    async model(messages) {
      return JSON.stringify(messages.at(-1).content.includes('toolResult')
        ? { type: 'final', text: '便签标题可以用「' + title + '」。' }
        : { tool: 'notes.add', input: '带水' });
    },
  });
  assert.deepEqual(chat.notes(), ['带水']);
  assert.ok(reply.includes(title));
});

test('a planner can repair the input to a read-only tool using the error observation', async () => {
  const chat = conversation();
  let calls = 0;
  const reply = await chat.turn('请帮我算出 37 乘 9 的结果。', {
    async model(messages) {
      calls++;
      if (calls === 1) return JSON.stringify({ tool: 'calculate', input: '37 ×' });
      const observation = JSON.parse(messages.at(-1).content).toolResult;
      assert.equal(observation.tool, 'calculate');
      assert.ok(observation.output);
      if (calls === 2) {
        assert.equal(observation.status, 'error');
        return JSON.stringify({ tool: 'calculate', input: '37 × 9' });
      }
      assert.equal(calls, 3);
      assert.equal(observation.status, 'ok');
      assert.match(observation.output, /333/);
      return JSON.stringify({ type: 'final', text: '37 × 9 = 333。' });
    },
  });
  assert.equal(calls, 3);
  assert.match(reply, /333/);
  assert.equal(chat.writes.length, 0);
});

test('after phone confirmation the receipt can be saved offline or with a model, without repeating the action', async () => {
  const goal = '在时钟里启动秒表';
  const message = '已核实秒表正在计时。';
  let remoteTurns = 0;
  async function model(messages) {
    remoteTurns++;
    const { toolResult } = JSON.parse(messages.at(-1).content);
    if (toolResult.tool === 'phone') {
      assert.equal(toolResult.output, message);
      return JSON.stringify({ tool: 'notes.add', from: 'last' });
    }
    assert.equal(toolResult.tool, 'notes.add');
    return JSON.stringify({ type: 'final', text: '已记录。' });
  }
  for (const selected of [undefined, model]) {
    const chat = conversation();
    let phoneCalls = 0;
    await chat.turn(goal + '，把结果记到清单里', {
      model: selected, resumeAfterPhone: { goal, status: 'completed', message },
      async phone() { phoneCalls++; return { status: 'unverified', message: '被重复执行。' }; },
    });
    assert.equal(phoneCalls, 0);
    assert.deepEqual(chat.notes(), [message]);
  }
  assert.equal(remoteTurns, 2);
});

test('a clarification returns to the same conversation and uses the answer on Claude and ChatGPT', async t => {
  const question = '这条待办要记什么？';
  const answer = '明天给花浇水';
  function decide(messages) {
    const last = messages.at(-1);
    if (last.content === '帮我记一条待办') return { type: 'ask', text: question };
    assert.ok(messages.some(message => message.role === 'assistant' && message.content === question));
    assert.ok(messages.some(message => message.role === 'user' && message.content === answer));
    if (last.content.includes('toolResult')) return { type: 'final', text: '已经记下明天给花浇水。' };
    return { tool: 'notes.add', input: answer };
  }
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.anthropic.com/v1/messages');
    calls++;
    const body = JSON.parse(options.body);
    assert.equal(typeof body.system, 'string');
    return Response.json({ type: 'message', role: 'assistant', stop_reason: 'end_turn',
      content: [{ type: 'text', text: JSON.stringify(decide(body.messages)) }] });
  });
  const subscription = makeChatAgentModel({ model: 'chosen-subscription', transport: {
    async reply(model, instructions, history) {
      calls++;
      assert.equal(model, 'chosen-subscription');
      assert.equal(typeof instructions, 'string');
      return JSON.stringify(decide(history));
    },
    async cancel() {},
  } });
  const claude = makeChatAgentModel({ config: { ...config, baseUrl: 'https://api.anthropic.com/v1' } });
  for (const model of [claude, subscription]) {
    const chat = conversation();
    assert.equal(await chat.turn('帮我记一条待办', { model }), question);
    assert.equal(chat.writes.length, 0);
    await chat.turn(answer, { model });
    assert.deepEqual(chat.notes(), [answer]);
  }
  assert.equal(calls, 6);
});

test('a local draft preserves its exact multiline body across chat turns', async () => {
  const chat = conversation();
  let draft;
  const body = '周五一起读书。\n\n请带上这两样：\n- 笔记本\n- 水杯';
  const saved = await chat.turn('把以下内容存为工作稿：' + body, {
    async saveDraft(next) { draft = { ...next }; },
  });
  assert.equal(draft?.body, body);
  assert.equal(draft.revision, 1);
  assert.ok(draft.title && saved.includes(draft.title));
  assert.equal(chat.events.at(-1).name, '保存工作稿');
  assert.equal(chat.events.at(-1).status, 'completed');

  const read = await chat.turn('查看工作稿', { draft });
  assert.ok(read.includes(body));
  assert.equal(chat.events.at(-1).name, '读取工作稿');
  assert.equal(chat.events.at(-1).status, 'completed');
});

test('the selected model reads the draft before creating or revising it and a stale write leaves the new version intact', async t => {
  const chat = conversation();
  const writes = [];
  const title = '读书会通知';
  const start = '周五下午三点，图书馆见。';
  const revised = '周五下午四点，图书馆见。';
  const rejected = '周五上午九点，图书馆见。';
  const scenarios = [
    { prompt: '给读书会写一版通知并保存为工作稿。', body: start, expected: 0 },
    { prompt: '把工作稿里的三点改成四点，其他文字保留。', body: revised, expected: 1 },
    { prompt: '把工作稿的活动时间改成上午九点。', body: rejected, expected: 1 },
  ];
  let scenario;
  let observed;
  const model = makeChatAgentModel({ config });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://model.example/v1/chat/completions');
    const { messages } = JSON.parse(options.body);
    const last = messages.at(-1).content;
    let next;
    if (last === scenario.prompt) {
      next = { tool: 'draft.read' };
    } else {
      const { toolResult } = JSON.parse(last);
      if (toolResult.tool === 'draft.read') {
        assert.equal(toolResult.status, 'ok');
        observed = JSON.parse(toolResult.output);
        next = { tool: 'draft.write', title, body: scenario.body, expectedRevision: scenario.expected };
      } else {
        assert.equal(toolResult.tool, 'draft.write');
        next = { type: 'final', text: '工作稿处理完毕。' };
      }
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(next) } }] });
  });

  for (let index = 0; index < scenarios.length; index++) {
    scenario = scenarios[index];
    observed = undefined;
    const previous = writes.at(-1);
    const report = await chat.turn(scenario.prompt, {
      draft: previous, model,
      async saveDraft(next) { writes.push({ ...next }); },
    });
    assert.deepEqual(observed, previous ?? { revision: 0 });
    if (index < 2) {
      assert.deepEqual(writes.at(-1), { title, body: scenario.body, revision: index + 1 });
      assert.ok(report.includes(title));
    } else {
      assert.equal(writes.length, 2);
      assert.deepEqual(writes.at(-1), { title, body: revised, revision: 2 });
      assert.equal(chat.events.at(-1).name, '保存工作稿');
      assert.equal(chat.events.at(-1).status, 'failed');
      assert.match(report, /版本|更新|重读|重新读取/);
    }
  }
});

test('a model cannot overwrite a conversation draft while answering an unrelated question', async () => {
  const chat = conversation();
  const draft = { title: '原有通知', body: '周五见。', revision: 3 };
  let saves = 0;
  await chat.turn('为什么天是蓝色的？', {
    draft,
    async model() {
      return JSON.stringify({ tool: 'draft.write', title: '别的标题', body: '另一段内容。', expectedRevision: 3 });
    },
    async saveDraft() { saves++; },
  });
  assert.equal(saves, 0);
  assert.deepEqual(draft, { title: '原有通知', body: '周五见。', revision: 3 });
});

test('a subscription turn reads an entire long draft across the native per-message limit', async () => {
  const draft = {title:'行程',body:'第一日\n' + '步行'.repeat(5743) + '🌲' + '夜宿山下。'.repeat(720),revision:2};
  assert.ok(draft.body.length > 12000 && draft.body.length <= 16000);
  let calls = 0;
  const model = makeChatAgentModel({ model:'selected',transport:{
    async cancel() {},
    async reply(chosen,system,raw) {
      calls++;
      const received = raw.slice(-24).map(m=>({...m,content:m.content.slice(0,12000)}));
      if (calls === 1) return JSON.stringify({tool:'draft.read'});
      const parts = received.filter(m=>m.role==='user' && m.content.startsWith('[同一条消息 '));
      assert.ok(parts.length >= 2);
      const json = parts.map((m,i)=>{
        const header='[同一条消息 '+(i+1)+'/'+parts.length+']\n';
        assert.ok(m.content.startsWith(header));
        return m.content.slice(header.length);
      }).join('');
      assert.deepEqual(JSON.parse(JSON.parse(json).toolResult.output),draft);
      return JSON.stringify({type:'final',text:'最后一段写的是夜宿山下。'});
    }
  }});
  const chat = conversation();
  assert.equal(await chat.turn('工作稿最后一段写了什么？',{draft,model}),'最后一段写的是夜宿山下。');
  assert.equal(calls,2);
});

test('an edit following a draft accepts ordinary corrections through the checked revision', async () => {
  const title = '读书会通知';
  for (const correction of ['把活动改到周五','改到周五','改成周五','把集合地点换到东门','用更口语的语气','删掉第二段','短一点']) {
    const original={title,body:'读书会定在周三。\n集合地点在西门。',revision:1};
    const chat=conversation();
    chat.messages.push(user('写一份读书会通知，存为工作稿'),assistant('已保存工作稿《读书会通知》，第 1 版。'));
    let saved;
    const next=[{tool:'draft.read'},
      {tool:'draft.write',title,body:'读书会定在周五，东门见！',expectedRevision:1},
      {type:'final',text:'调整好了。'}];
    await chat.turn(correction,{draft:original,model:async()=>JSON.stringify(next.shift()),
      saveDraft:async(draft,expected)=>{assert.equal(expected,1);saved=draft;}});
    assert.equal(saved?.revision,2,correction);
  }
});

test('a Qwen tool name in the type field executes only the same strictly shaped tool', async t => {
  let raw = '{"type":"notes.add","input":"带水壶"}';
  const model = makeChatAgentModel({ config });
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://model.example/v1/chat/completions');
    const latest = JSON.parse(opts.body).messages.at(-1);
    let content = raw;
    if (latest.content.includes('toolResult')) {
      const { toolResult } = JSON.parse(latest.content);
      assert.equal(toolResult.tool, 'notes.add');
      assert.equal(toolResult.status, 'ok');
      content = '{"type":"final","text":"已记录。"}';
    }
    return Response.json({ choices: [{ message: { content } }] });
  });
  const chat = conversation();
  await chat.turn('再加一条带水壶', { model });
  assert.deepEqual(chat.writes, [['带水壶']]);
  for (raw of [
    '{"type":"notes.unknown","input":"带水壶"}',
    '{"type":"notes.add","tool":"notes.add","input":"带水壶"}',
    '{"type":"notes.add","input":"带水壶","extra":true}',
  ]) {
    const other = conversation();
    await assert.rejects(other.turn('再加一条带水壶', { model }), /格式|识别|支持/);
    assert.deepEqual(other.writes, []);
  }
});

test('an echoed expression or empty Qwen question can finish an unambiguous computation and save', async () => {
  const request = '算一下 125 × 8，把结果记到清单里';
  for (const [prompt, raw, completes] of [
    [request, '{"type":"ask","text":"125 × 8"}', true],
    [request, '{"type":"ask","text":""}', true],
    ['帮我起草一份通知', '{"type":"ask","text":"要用什么标题？"}', false],
    ['把这句对白变得更生动', '{"type":"ask","text":"125 × 8"}', false],
  ]) {
    let calls = 0;
    const model = makeChatAgentModel({ model: 'Qwen2.5', transport: {
      async reply() { calls++; return raw; }, async cancel() {},
    } });
    const chat = conversation();
    const answer = await chat.turn(prompt, { model });
    assert.equal(calls, 1);
    if (completes) {
      assert.match(answer, /1000/);
      assert.equal(chat.writes.length, 1);
      assert.match(chat.writes[0][0], /1000/);
      assert.deepEqual(chat.events.filter(e => e.status === 'completed').map(e => e.name), ['计算', '写入清单']);
    } else {
      assert.equal(answer, JSON.parse(raw).text);
      assert.deepEqual(chat.writes, []);
      assert.deepEqual(chat.events, []);
    }
  }
});
