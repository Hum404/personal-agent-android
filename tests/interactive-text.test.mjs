import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { literalEdit, interactiveCommandAllowed } from '../src/interactiveGoalPolicy.ts';
import { makeGoalModelPlanner, runPhoneGoal, describePhoneGoal } from '../src/phoneGoal.ts';

const node = (id,label,role,selected = false) =>
  ({id,label,role,selected,clickable:role === 'tab' || role === 'button',scrollable:false});

const paint = {appLabel:'画板',packageName:'example.canvas',field:'标题',text:'周末画展',destination:'预览',
  goal:'在画板应用里，在标题栏填入「周末画展」，再切换到预览'};
const archive = {appLabel:'Museum',packageName:'example.museum',field:'Caption',text:'Spring Moon',destination:'Gallery',
  goal:'In the Museum app, enter "Spring Moon" into the Caption field and then open Gallery'};

function fixture(task, {acceptWithoutEdit = false,staticHeading = false,planner, switchScope = false} = {}) {
  let filled = false, inPreview = false, revision = 1, phaseReads = 0;
  const actions = [], requests = [], receipts = [];
  const field = () => node('f'+revision,task.field,'input',filled);
  const title = () => node('h'+revision,task.destination,'heading');
  const scene = () => inPreview ? [title(),node('v'+revision,task.text,'value')] :
    [field(), node('t'+revision,task.destination,'tab'), ...(staticHeading ? [title()] : []),
      {...node('z','秘密令牌','input'),text:'hidden-field-value'},node('other','页码','input')];
  const feed = {reply:async(_model,_instructions,messages) => {
    const data = JSON.parse(messages.at(-1).content);
    requests.push(data);
    assert.ok(!data.items.some(n=>n.label==='秘密令牌' || n.label==='页码'));
    assert.ok(!JSON.stringify(messages).includes('hidden-field-value'));
    const edit = data.items.find(n=>n.role==='input');
    if (planner) return JSON.stringify(planner(data,edit));
    return JSON.stringify({kind:'act',command:data.stage === 'navigate' ?
      {op:'tap',id:data.items.find(n=>n.role==='tab').id} : {op:'setText',id:edit.id}});
  }, cancel:async()=>{}};
  const bridge = {
    startGoalTask:async(pkg,mode,target)=>{assert.deepEqual([pkg,mode,target],[task.packageName,'interactive',task.goal]);return 'session';},
    observeGoal:async()=>{await tick(); phaseReads++;
      if(switchScope && phaseReads >= 2) return {state:'stopped',revision:'',items:[],message:'已离开目标应用或打开其他窗口，导航已停止。'};
      return {state:'ready',revision:String(revision),items:scene()};},
    applyGoal:async(_s,r,c)=>{assert.equal(r,String(revision)); actions.push(c);
      if(c.op==='setText'){assert.deepEqual(c,{op:'setText',id:field().id});filled=!acceptWithoutEdit;}
      else if(c.op==='tap'){assert.ok(filled);inPreview=true;}
      else assert.fail(c.op);
      revision++;return true;},
    finishGoal:async(_s,m)=>{receipts.push(m);},stopGoal:async()=>{},
  };
  const run=()=>runPhoneGoal({...task,bridge,shareControls:true,
    modelPlanner:makeGoalModelPlanner({model:'configured',transport:feed})});
  return {actions,requests,receipts,run};
}

test('typed field action uses the exact quote from the goal, uniquely bound to the named safe field',()=>{
  const f=node('one','标题','input'), cmd={op:'setText',id:'one'};
  for (const [g,title] of [[paint.goal,'周末画展'],['在画板里，把标题改为“ 失去空白 ”',undefined],
    ['在画板里，把标题改为“雨 后”','雨 后'],[archive.goal,'Spring Moon']]) assert.equal(literalEdit(g)?.text,title,g);
  assert.equal(describePhoneGoal(paint.goal,paint.appLabel,paint.packageName).mode,'interactive');
  assert.ok(interactiveCommandAllowed(paint.goal,[f],cmd));
  for (const items of [[f,{...f,id:'other'}],[{...f,role:'tab'}],[{...f,label:'备注'}],[{...f,isPassword:true}],[{...f,selected:true}]]) {
    assert.ok(!interactiveCommandAllowed(paint.goal,items,cmd));
  }
  assert.ok(!interactiveCommandAllowed(paint.goal,[f],{...cmd,text:'模型生成的内容'}));
  for (const goal of ['不要在标题栏填入「周末」','在画板里，在标题栏填入「密码」','在画板里，在标题栏填入「x」或「y」',
    '在画板里，看看「周末」','在标题栏填入「abc」并发送']) assert.ok(!interactiveCommandAllowed(goal,[f],cmd),goal);
});

for (const task of [paint,archive]) test(task.appLabel+' verifies the user text and separately verifies the destination',async()=>{
  const f=fixture(task), result=await f.run();
  assert.equal(result.status,'completed',result.message);
  assert.deepEqual(f.actions.map(c=>c.op),['setText','tap']);
  assert.equal(f.actions.some(c=>'text' in c),false);
  assert.deepEqual(f.requests.map(r=>r.history),[[],['填写「'+task.field+'」']]);
  assert.deepEqual(f.requests.map(r=>r.stage),['fill','navigate']);
  assert.deepEqual(f.requests.map(data => data.items.map(r=>r.role)),[['input'],['tab']]);
  assert.ok(result.message.includes(task.text) && result.message.includes(task.destination));
  assert.deepEqual(f.receipts,[result.message]);
});

test('cannot finish by naming a target button, making up an edit or only filling the field',async()=>{
  const claim=(items)=>({kind:'done',evidenceId:items[0].id,value:items[0].label});
  for (const opts of [
    {planner:({items})=>claim(items)},
    {planner:(_,f)=>({kind:'act',command:{op:'setText',id:f.id,text:'not authorized'}})},
    {acceptWithoutEdit:true},
    {planner:({items},f)=> (!f || f.selected) ? claim(items) : {kind:'act',command:{op:'setText',id:f.id}}},
    {staticHeading:true,planner:({items},f)=> (!f || f.selected) ? claim(items) : {kind:'act',command:{op:'setText',id:f.id}}},
  ]) {
    const f=fixture(paint,opts), result=await f.run();
    assert.equal(result.status,'unverified');assert.deepEqual(f.receipts,[]);
  }
});

test('another foreground window invalidates a pending edit before acting',async()=>{
  const f=fixture(paint,{switchScope:true}),r=await f.run();
  assert.equal(r.status,'stopped');assert.deepEqual(f.actions,[]);
});

test('a fill-only task reports the independent matching state and needs no destination',async()=>{
  const task={...paint,goal:'在画板应用里，把标题改成「周末画展」'};
  const f=fixture(task),r=await f.run();
  assert.equal(r.status,'completed',r.message);
  assert.deepEqual(f.actions.map(c=>c.op),['setText']);assert.ok(!r.message.includes('进入'));
});

test('malformed edit choices get one format correction, without replaying provider text or executing either partial command',async()=>{
  const items=[node('field','标题','input'),node('preview','预览','button')];
  const observation={target:paint.goal,mode:'interactive',checkOnly:false,items};
  for (const recover of [true,false]) {
    const requests=[];
    const planner=makeGoalModelPlanner({model:'configured',transport:{
      async reply(_model,instructions,messages) {
        const payload=JSON.parse(messages[0].content);
        requests.push({instructions,payload});
        const [choice]=payload.decisions;
        if (requests.length === 2 && recover) return JSON.stringify(choice);
        return JSON.stringify(choice) + '{"kind":"stop","reason":"provider-private"}';
      }, cancel:async()=>{},
    }});
    const decision=await planner(observation,new AbortController().signal);
    assert.equal(requests.length,2);
    assert.deepEqual(requests[0].payload,requests[1].payload);
    assert.match(requests[1].instructions,/重新/);
    assert.ok(!JSON.stringify(requests).includes('provider-private'));
    if (recover) assert.deepEqual(decision,{kind:'act',command:{op:'setText',id:'field'}});
    else assert.equal(decision.kind,'stop');
  }
});
