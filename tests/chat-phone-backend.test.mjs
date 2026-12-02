import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareChatPhone,runApprovedChatPhone } from '../src/chatPhone.ts';
import { runChatAgent } from '../src/chatAgent.ts';
import { phoneTurn } from '../src/chatPhoneTurn.ts';
import { restoreConversation } from '../src/chatTaskTypes.ts';

const app = {label:'展览画板',packageName:'example.gallery'};
const goal = '在展览画板应用里开启网格';
function setup() {
  const events=[];
  let enabled=false, state='ready';
  const device={
    getApps:async()=>[app],getTaskStatus:async()=>({state:'idle'}),
    isAccessibilityEnabled:async()=>{events.push('access-status');return enabled;},
    startTask:()=>assert.fail('unexpected plain launch'),
    startGoalTask:()=>assert.fail('unexpected accessibility action'),
  };
  const adb={
    getAdbStatus:async()=>({state,message:'Shizuku '+state}),
    requestAdbPermission:()=>assert.fail('approval must be explicit'),
    startAdbGoalTask:async(pkg,mode,target)=>{events.push([pkg,mode,target]);return 's';},
    observeAdbGoal:async()=>({state:'stopped',revision:'',items:[],message:'屏幕已锁定，导航已停止。'}),
    finishAdbGoal:()=>assert.fail('unsuccessful task cannot finish'),stopAdbGoal:async()=>{},
  };
  const request={device,adb,backend:'adb',goal,app:app.packageName,modelName:'已连接的模型'};
  return {request,events,setStatus:v=>{state=v;},setAccess:v=>{enabled=v;}};
}
test('an ADB turn rechecks Shizuku availability and never relies on accessibility',async()=>{
  const h=setup();
  let approved=await prepareChatPhone(h.request);
  assert.equal(approved.kind,'approval');assert.equal(approved.backend,'adb');
  assert.match(approved.message,/ADB.*Shizuku/);assert.deepEqual(h.events,[]);
  h.setStatus('unauthorized');
  const run=approval=>runApprovedChatPhone({...h.request,approval,modelPlanner:()=>assert.fail()});
  assert.equal((await run(approved)).status,'unverified'); assert.deepEqual(h.events,[]);
  h.setStatus('ready'); approved=await prepareChatPhone(h.request);
  await run(approved); assert.deepEqual(h.events,[[app.packageName,'interactive',goal]]);
});
test('unsupported task or unavailable service explains how to continue without launching',async()=>{
  const h=setup();
  for(const [request,reason] of [
    [{...h.request,adb:null},/安装包无法连接/],
    [{...h.request,goal:'在展览画板应用里，在标题栏填入「周末画展」，再打开预览'},/输入原文需要无障碍/],
    [{...h.request,goal:'在展览画板里找一个最便宜的套餐'},/无障碍读取专用页面/],
  ]){
    const p=await prepareChatPhone(request);
    assert.equal(p.kind,'permission');assert.equal(p.backend,'adb');assert.match(p.message,reason);
  }
  assert.deepEqual(h.events,[]);
});
test('switching method re-presents consent and a restored ADB pending turn keeps its method',async()=>{
  const h=setup();h.setAccess(true);
  let backend='adb'; const shown=[];
  const result=await phoneTurn({...h.request,backend:()=>backend,signal:new AbortController().signal,onProgress:()=>{},
    onStart:()=>assert.fail('obsolete approval launched'),ask:async p=>{
      shown.push(p);
      if(shown.length===1){backend='accessibility';return {kind:'approve'};}
      return {kind:'decline'};
    }});
  assert.equal(result.status,'stopped');assert.equal(shown.length,2);
  assert.equal(shown[0].backend,'adb');assert.match(shown[1].message,/通过无障碍/);
  assert.deepEqual(h.events,['access-status']);
  const restored=restoreConversation({id:'c',title:'画板',updatedAt:1,messages:[{id:'m',role:'assistant',text:'',
    task:{prompt:goal,status:'awaiting',steps:[],pending:shown[0]}}]});
  assert.equal(restored.messages[0].task.pending.backend,'adb');
});

test('an agent subgoal cannot drop the requested field or preview from the phone approval',async()=>{
  const original='在展览画板应用里，在标题栏填入「周末画展」，再打开预览';
  for(const subgoal of ['打开预览','在标题栏填入「周末画展」']) {
    const calls=[];
    await runChatAgent({
      messages:[{role:'user',content:original}],notes:[],saveNotes:()=>assert.fail(),
      signal:new AbortController().signal, detectedPhone:{app:app.label,goal:original},
      model:async()=>JSON.stringify({tool:'phone',app:app.label,goal:subgoal}),
      phone:async(name,target)=>{calls.push([name,target]);return {status:'unverified',message:'用户停止'};},
    });
    assert.deepEqual(calls,[[app.label,original]]);
  }
});
