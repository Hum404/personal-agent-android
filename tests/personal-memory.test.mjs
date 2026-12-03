import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runChatAgent } from '../src/chatAgent.ts';
import { matchingPersonalPreferences, personalMemoryIntent, validPersonalMemory } from '../src/personalMemory.ts';

const user = content => ({role:'user',content});
const assistant = content => ({role:'assistant',content});
function device() {
  let rows = [];
  const store = {read:async()=>structuredClone(rows),update:async fn=>{rows=fn(rows);}};
  const turn = (prompt, extra={}) => runChatAgent({memory:store,messages:[user(prompt)],notes:[],
    saveNotes:()=>assert.fail('preference management must not change a checklist'),signal:new AbortController().signal,...extra});
  return {turn,store};
}

test('new chat reads an explicitly saved preference, edits it, lists it and forgets it without a model',async()=>{
  const {turn,store} = device();
  assert.match((await turn('记住我的午餐预算是30元')).text,/30元/);
  assert.match((await turn('我午餐预算是多少？')).text,/30元/);
  assert.match((await turn('以后午餐预算改为40元')).text,/已更新.*40元/);
  await turn('请记住我的展签字号为小四');
  assert.match((await turn('查看我的长期偏好')).text,/午餐预算\s+40元\n• 展签字号\s+小四/);
  assert.match((await turn('忘掉我的午餐预算')).text,/已从长期偏好中移除/);
  assert.match((await turn('我午餐预算是多少')).text,/还没有保存/);
  assert.deepEqual(await store.read(),[{topic:'展签字号',value:'小四'}]);
});

test('recommendation in new chat only shares pertinent explicit settings with the model',async()=>{
  const {turn}=device();
  await turn('记住我的午餐预算是30元');
  await turn('记住我的装帧偏好是裸脊精装');
  await turn('以后午餐预算改为40元');
  const localRead = await turn('列出我的偏好');
  const question='按我的预算推荐午餐';
  const model=async(history,system)=>{
    const payload=JSON.stringify(history);
    assert.match(payload,/午餐预算/); assert.match(payload,/40元/); assert.doesNotMatch(payload,/裸脊精装|30元|装帧偏好/);
    assert.match(system,/当下的要求优先/);
    assert.equal(history.at(-1).content,question);
    return JSON.stringify({type:'final',text:'按你的 40 元预算，可以考虑一碗牛肉面。'});
  };
  assert.match((await turn(question,{model})).text,/40 元/);
  await turn(question,{model,messages:[user('列出我的偏好'),assistant(localRead.text),user(question)]});
  assert.match((await turn(question)).text,/午餐预算是40元.*模型/);
  for(const prompt of ['买书预算有什么建议','推荐午餐，但这次别用我的长期偏好','把“午餐”翻译成英语']) {
    await turn(prompt,{model:async history=>{
      assert.doesNotMatch(JSON.stringify(history),/40元|裸脊精装/);
      return JSON.stringify({type:'final',text:'明白。'});
    }});
  }
  await turn('忘掉我的午餐预算');
  await turn(question,{model:async history=>{
    assert.doesNotMatch(JSON.stringify(history),/40元|personalPreferences/);
    return JSON.stringify({type:'ask',text:'你想花多少钱？'});
  }});
});

test('implicit disclosures, notes, reminders, quotations, questions and negations never create persistent data',async()=>{
  for(const prompt of ['我午餐预算是30元','明天下午三点提醒我交图','记住明天要带水','不要记住我的喜好是绿色',
    '把我的午餐预算记到清单里','记住我的午餐预算是多少？','润色这句话：记住我的午餐预算是30元','这次我的午餐预算改为30元'])
    assert.equal(personalMemoryIntent(prompt),null,prompt);
  const {store,turn}=device();
  assert.match((await turn('记住我的密码是1234')).text,/密码管理器/);
  assert.deepEqual(await store.read(),[]);
  assert.equal(validPersonalMemory([{topic:'字号',value:'四号'},{topic:'字号',value:'小四'}]),false);
  assert.deepEqual(matchingPersonalPreferences('看看电影',[{topic:'咖啡糖量',value:'少糖'}]),[]);
});

test('failed writes and aborted local operations cannot return a success receipt',async()=>{
  const {turn,store}=device();
  const failStore={...store,update:async()=>{throw Error('存储空间不足');}};
  await assert.rejects(turn('记住我的午餐预算是30元',{memory:failStore}),/存储空间不足/);
  await assert.rejects(turn('记住我的午餐预算是30元',{signal:AbortSignal.abort()}));
  assert.deepEqual(await store.read(),[]);
});
