import test from 'node:test';
import assert from 'node:assert/strict';
import { asksToContinue, asksWhyStopped, canResume, describeBlock, unfinishedTask } from '../src/chatContinuation.ts';
import { restoreConversation } from '../src/chatTaskTypes.ts';

const bili = {label:'哔哩哔哩',packageName:'tv.danmaku.bili'};
const goal = '打开，哔哩哔哩搜索丽都假日，点开第一个视频';
const task = {prompt:goal,status:'failed',steps:[{id:'1',name:'操控手机',status:'failed',summary:'卡片点击后未看到视频详情标题。'}],
  phone:{app:bili,goal,progress:'已点击第一个视频',outcome:'failed',reason:'卡片点击后未看到视频详情标题。',
    checkpoint:{mode:'videoSearch',packageName:bili.packageName,query:'丽都假日',title:'周末的丽都假日'}}};
const user = text => ({id:text,role:'user',text});
const row = (id,t) => ({id,role:'assistant',text:'结果',task:t});

test('resume accepts conversational wording only when the entire message is a continuation', () => {
  for (const input of ['继续啊，没完成','继续，没完成','还没做完呢，继续吧','重试','接着做','没完成','继续吧','继续啊，还没弄完呢','keep going'])
    assert.ok(asksToContinue(input),input);
  for (const input of ['继续写工作稿','不要继续','在时钟里继续计时','继续搜索另外一个词','为什么','继续付款','继续下单']) assert.ok(!asksToContinue(input),input);
  assert.ok(asksWhyStopped('？？？为什么'));
});

test('use the last actual task even after explanation or an old empty retry', () => {
  const kfc={...task,prompt:'打开肯德基，找到一个最便宜的套餐'};
  const msgs=[user(kfc.prompt),row('kfc',kfc),user(goal),row('bili',task),
    user('？？？为什么'),{id:'reason',role:'assistant',text:'需要原来的结果'},
    user('继续啊，没完成'),row('empty',{prompt:'继续啊，没完成',status:'failed',steps:[]})];
  assert.equal(unfinishedTask(msgs),task);
  assert.equal(unfinishedTask(msgs,'kfc'),kfc);
  assert.equal(unfinishedTask(msgs,'empty'),task);
  assert.equal(unfinishedTask([...msgs,user('明天星期几'),row('other',{prompt:'明天星期几',status:'completed',steps:[]})]),undefined);
  assert.equal(unfinishedTask([...msgs,user('明天星期几'),{id:'legacy',role:'assistant',text:'星期三'}]),undefined);
  assert.equal(unfinishedTask(msgs,'never'),undefined);
  assert.ok(canResume({...task,status:'completed',phone:{...task.phone,outcome:'partial'}}));
  assert.ok(!canResume({...task,status:'completed',phone:{...task.phone,outcome:'verified'}}));
  assert.ok(canResume({...task,status:'completed',phone:{...task.phone,outcome:'failed'}}));
  assert.match(describeBlock(task),/已点击第一个视频[\s\S]+未看到视频详情标题/);
  assert.match(describeBlock({...task,phone:undefined,steps:[{...task.steps[0],summary:'这项操作需要你在手机上亲自完成。'}]}),/记录没有说明具体/);
});

test('reopen keeps chosen app and public result title, never old consent or access IDs', () => {
  const stored={id:'test',title:'task',updatedAt:1,messages:[user(goal),row('bili',task)]};
  const actual=unfinishedTask(restoreConversation(JSON.parse(JSON.stringify(stored))).messages);
  assert.deepEqual(actual.phone,task.phone);
  const foreign={...task.phone.checkpoint,packageName:'elsewhere.app',approved:true,id:'previous-screen'};
  const other=restoreConversation({...stored,messages:[row('bad',{...task,phone:{...task.phone,checkpoint:foreign}})]});
  assert.equal(other.messages[0].task.phone.checkpoint,undefined);
});


test('persisted menu observations remain scoped to the specific installed app', () => {
  const app={label:'肯德基',packageName:'com.yek.android.kfc.activitys'};
  const goal='打开肯德基，找到一个最便宜的套餐';
  const checkpoint={mode:'menuCompare',packageName:app.packageName,offers:[{name:'测试套餐',priceFen:1980}],limited:false,truncated:false};
  const restore = cp => restoreConversation({id:'c',title:'菜单查询',updatedAt:12,messages:[
    row('last',{prompt:goal,status:'running',steps:[],phone:{goal,app,checkpoint:cp}})]}).messages[0].task;
  assert.equal(restore(checkpoint).status,'interrupted');
  assert.deepEqual(restore({...checkpoint,sessionId:'expired',action:'tap'}).phone.checkpoint,checkpoint);
  assert.equal(restore({...checkpoint,packageName:'com.another.store'}).phone.checkpoint,undefined);
  assert.equal(restore({...checkpoint,offers:[{name:'测试套餐',priceFen:-1}]}).phone.checkpoint,undefined);
});
