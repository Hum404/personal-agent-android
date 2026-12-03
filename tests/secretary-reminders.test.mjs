import {test} from 'node:test';
import assert from 'node:assert/strict';
import {handleReminderChat,restoreReminderContext} from '../src/secretaryReminders.ts';

function setup() {
  const db=new Map();
  const writes=[];
  let n=0,permitted=true;
  const bridge={list:async()=>Array.from(db.values()),requestPermission:async()=>permitted,
    async save(id,title,dueAt,sourceChatId){const r={id,title,dueAt,sourceChatId,status:'scheduled',exact:false};db.set(id,r);writes.push(r);return r;},
    async reschedule(id,expected,dueAt){const old=db.get(id);assert.equal(old.dueAt,expected);return this.save(id,old.title,dueAt,old.sourceChatId);},
    async remove(id){return db.delete(id);}};
  const now=new Date(2026,11,3,12,0);
  const ask=(text,opts={})=>handleReminderChat({text,now,chatId:'chat-a',requestId:'msg-'+ ++n,bridge,signal:new AbortController().signal,...opts});
  return {db,writes,bridge,ask,now,deny:()=>{permitted=false;}};
}

test('chats share one real reminder: create, list, reschedule, remove',async()=>{
  const {ask,writes,db}=setup();
  const created=await ask('明天下午四点提醒我还书');
  assert.match(created.text,/还书.*16:00/);assert.match(created.text,/延后/);
  const listed=await ask('我还有哪些提醒',{chatId:'new'});
  assert.match(listed.text,/16:00.*还书/);
  const moved=await ask('把还书改到五点',{chatId:'new'});
  assert.match(moved.text,/17:00/);assert.equal(writes[0].id,writes[1].id);
  assert.equal(writes[1].sourceChatId,'chat-a');
  const delayed=await ask('把它推迟半小时',{previous:restoreReminderContext(moved.reminder)});
  assert.match(delayed.text,/17:30/);assert.equal(db.size,1);
  assert.match((await ask('取消还书的提醒',{chatId:'third'})).text,/已取消/);assert.equal(db.size,0);
  assert.match((await ask('查看提醒')).text,/没有待提醒/);
});

test('a missing date, period, or subject can be completed in a later user message',async()=>{
  const {ask,writes}=setup();
  let r=await ask('提醒我取书');assert.equal(r.awaitingInput,true);assert.equal(writes.length,0);
  r=await ask('明天下午四点',{previous:restoreReminderContext(r.reminder)});
  assert.match(r.text,/取书.*16:00/);
  r=await ask('明天下午提醒我上课');assert.equal(r.awaitingInput,true);
  r=await ask('四点',{previous:r.reminder});assert.match(r.text,/上课.*16:00/);
  r=await ask('明天五点提醒我还书');assert.equal(r.awaitingInput,true);
  r=await ask('下午',{previous:r.reminder});assert.match(r.text,/还书.*17:00/);
  r=await ask('明天18:00提醒我');assert.equal(r.awaitingInput,true);
  r=await ask('浇花',{previous:r.reminder});assert.match(r.text,/浇花.*18:00/);
});

test('resolving two reminders of the same name uses a fresh lookup and the selected ID',async()=>{
  const {ask,writes,db}=setup();
  await ask('明天上午十点提醒我还书');await ask('后天下午四点提醒我还书');
  const choice=await ask('取消还书的提醒',{chatId:'another'});assert.equal(choice.awaitingInput,true);assert.equal(db.size,2);
  const done=await ask('第二个',{previous:restoreReminderContext(choice.reminder)});
  assert.match(done.text,/已取消/);assert.deepEqual([...db.keys()],[writes[0].id]);
});

test('declined notifications, ambiguous/recurring commands, and past times cannot create',async()=>{
  const {ask,writes,deny}=setup();
  for(const text of ['昨天晚上十点提醒我读书','每天十点提醒我喝水','十分钟后提醒我读书，然后十五分钟后提醒我跑步']) {
    assert.ok((await ask(text)).text);assert.equal(writes.length,0);
  }
  deny();assert.match((await ask('十分钟后提醒我读书')).text,/通知/);assert.equal(writes.length,0);
});

test('the model may extract literal spans from an explicit natural-language reminder',async()=>{
  const {ask,writes}=setup();
  const text='明天下午四点给我一个提醒，我得给图书馆还书';
  const ok=await ask(text,{model:async()=>JSON.stringify({title:'给图书馆还书',when:'明天下午四点'})});
  assert.match(ok.text,/给图书馆还书.*16:00/);
  const bad=await ask(text,{model:async()=>JSON.stringify({title:'还电脑',when:'明天下午四点'})});
  assert.equal(bad,null);assert.equal(writes.length,1);
});

test('unrelated utterances and reported or quoted reminders cause no device action',async()=>{
  const {ask,writes}=setup();
  for(const text of ['你是谁','怎么设置提醒','解释“明天下午四点提醒我还书”','朋友说“明天下午四点提醒我还书”','她提醒我明天下午四点还书','取消会议','把行距改到五点']) assert.equal(await ask(text),null,text);
  assert.equal(writes.length,0);
});

test('replaying an input does not create a second reminder; a failed readback cannot claim success',async()=>{
  const {ask,writes,bridge}=setup();
  await ask('15分钟后提醒我休息',{requestId:'retry'});await ask('15分钟后提醒我休息',{requestId:'retry'});
  assert.equal(writes.length,1);
  const stale={...bridge,list:async()=>[]};
  assert.match((await ask('18分钟后提醒我休息',{bridge:stale})).text,/确认/);
});

test('retry of the same relative edit is idempotent; a daily list keeps its selected day',async()=>{
  const {ask,writes}=setup();
  await ask('明天下午三点提醒我练琴');await ask('后天早上八点提醒我晨读');
  const list=await ask('我明天有哪些提醒');assert.match(list.text,/练琴/);assert.doesNotMatch(list.text,/晨读/);
  const options={chatId:'new-chat',requestId:'one-edit'};
  const responses=await Promise.all([ask('把练琴推迟半小时',options),ask('把练琴推迟半小时',options)]);
  const again=await ask('把练琴推迟半小时',options);
  assert.deepEqual(responses,[again,again]);assert.match(again.text,/15:30/);assert.equal(writes.length,3);
  const plain=await ask('老师给我留了个提醒：明天下午两点归还材料',{model:async()=>assert.fail('unrequested reminder model extraction')});
  assert.equal(plain,null);
});
