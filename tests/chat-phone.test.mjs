import assert from 'node:assert/strict';
import { test } from 'node:test';
import { phoneTurn } from '../src/chatPhoneTurn.ts';
import { prepareChatPhone, runApprovedChatPhone, resolveChatPhoneFollowup } from '../src/chatPhone.ts';

const clock = { label: 'Clock', packageName: 'com.android.deskclock' };
const otherClock = { label: '时钟', packageName: 'another.clock' };
const reader = { label: '阅读器', packageName: 'example.reader' };
const basicGoal = '在时钟里启动秒表';
function deviceFor(apps = [clock, reader]) {
  const started = [], opened = [], applied = [];
  let running = false;
  const row = (id,label,clickable,selected = false) => ({id,label,clickable,selected,scrollable:false});
  return {
    enabled: true, busy: false, started, opened, applied, apps,
    getApps() { return Promise.resolve(this.apps); },
    async getTaskStatus() { return { state: this.busy ? 'active' : 'idle', appName:null, packageName:null, stepIndex:0, stepCount:0, message:'' }; },
    async isAccessibilityEnabled() { return this.enabled; },
    async openAccessibilitySettings() {},
    async startTask(pkg,steps) { opened.push([pkg,steps]); },
    async startGoalTask(...args) { started.push(args); return 'session'; },
    async observeGoal() {
      return {state:'ready',revision:running ? '2' : '1',
        items:[row('tab','Stopwatch',true,true),row('action',running ? 'Pause' : 'Start',!running)]};
    },
    async applyGoal(id,rev,command) {
      applied.push(command);
      if (id === 'session' && rev === '1' && command.id === 'action') { running = true; return true; }
      return false;
    },
    async finishGoal() {}, async stopGoal() {},
  };
}

test('resolve installed apps without opening the phone, ask on duplicates, and keep current choices local', async () => {
  const device = deviceFor([clock, otherClock, reader]);
  let pending = await prepareChatPhone({goal:basicGoal,device,modelName:'test · example'});
  assert.equal(pending.kind,'choose');
  assert.deepEqual(pending.candidates, [clock, otherClock]);
  assert.equal(device.started.length,0);
  pending = await prepareChatPhone({goal:pending.goal,app:clock.packageName,device});
  assert.equal(pending.kind,'approval'); assert.deepEqual(pending.app,clock); assert.equal(pending.modelName,null);
  assert.equal((await prepareChatPhone({goal:'找到书架',app:'不存在',previousApp:clock,device})).kind,'blocked');
  assert.equal((await prepareChatPhone({goal:'在未安装画板里给线条加粗',previousApp:clock,device})).kind,'blocked');
  assert.equal((await prepareChatPhone({goal:'在未安装画板里给线条加粗',app:clock.packageName,device})).kind,'blocked');
  const explicitLaunch=await prepareChatPhone({goal:'打开阅读器',previousApp:clock,device});
  assert.equal(explicitLaunch.kind,'approval');assert.deepEqual(explicitLaunch.app,reader);
  assert.equal((await prepareChatPhone({goal:'在时钟里启动秒表',app:'阅读器',device})).kind,'blocked');
  const close = await prepareChatPhone({goal:'找到书架',app:'阅读',previousApp:clock,device});
  assert.equal(close.kind,'choose'); assert.deepEqual(close.candidates,[reader]);
  assert.equal((await prepareChatPhone({goal:'找到书架',device})).kind,'choose');
  assert.equal((await prepareChatPhone({goal:'找到书架',previousApp:reader,device})).app.packageName,reader.packageName);
});

test('inline OS permission, single confirmation and real stop-watch evidence; local planning never invokes a model', async () => {
  const device = deviceFor(), options = {goal:basicGoal,device,modelName:'provider · connected'};
  device.enabled = false;
  const permission = await prepareChatPhone(options);
  assert.equal(permission.kind,'permission');
  assert.deepEqual(device.started,[]);
  device.enabled = true;
  const approval = await prepareChatPhone(options);
  assert.equal(approval.kind,'approval'); assert.equal(approval.modelName,null);
  assert.match(approval.message,/本机/); assert.match(approval.message,/provider · connected/);
  const progress = [];
  const oneRun = {approval, device, modelName:options.modelName, modelPlanner:() => assert.fail(), onProgress:p=>progress.push(p)};
  const [receipt,duplicate] = await Promise.all([runApprovedChatPhone(oneRun),runApprovedChatPhone(oneRun)]);
  assert.equal(receipt.status,'completed'); assert.match(receipt.message,/正在计时/);
  assert.deepEqual(device.started, [[clock.packageName,'startStopwatch','秒表']]);
  assert.deepEqual(device.applied, [{op:'tap',id:'action'}]); assert.ok(progress.length);
  assert.equal(duplicate.status,'stopped');
});

test('cloud interaction names the exact model and does not reuse consent after a provider or target changes',async()=>{
  const device=deviceFor();
  const options={goal:'把主题设置为蓝色',app:reader.label,device,modelName:'modelhost · a'};
  assert.equal((await prepareChatPhone({...options, modelName:null})).kind,'blocked');
  const approval=await prepareChatPhone(options);
  assert.equal(approval.kind,'approval'); assert.equal(approval.modelName,options.modelName);
  for (const label of ['阅读器','modelhost · a','控件','可见读数','最近几步操作']) assert.ok(approval.message.includes(label));
  assert.equal((await runApprovedChatPhone({approval,device,modelName:'another host · a',modelPlanner:()=>assert.fail()})).status,'unverified');
  assert.equal(device.started.length,0);
  const second=await prepareChatPhone(options);
  device.apps=[clock];
  assert.equal((await runApprovedChatPhone({approval:second,device,modelName:options.modelName,modelPlanner:()=>assert.fail()})).status,'unverified');
  assert.equal(device.started.length,0);
});

test('a single app launch requires no accessibility permission or cloud observation, and reports exactly what Android accepted',async()=>{
  const device=deviceFor();
  device.enabled=false;
  const approval=await prepareChatPhone({goal:'帮我打开时钟',device});
  assert.equal(approval.kind,'approval');assert.equal(approval.modelName,null);
  assert.deepEqual(device.opened,[]);
  const receipt=await runApprovedChatPhone({approval,device});
  assert.equal(receipt.status,'observed');assert.match(receipt.message,/接受打开/);
  assert.deepEqual(device.opened,[[clock.packageName,[]]]);
  assert.deepEqual(device.started,[]);
});

test('cancelled, busy and disabled sessions never launch an app',async()=>{
  const device=deviceFor(), options={goal:basicGoal,device};
  const approval=await prepareChatPhone(options);
  device.busy=true;
  assert.equal((await prepareChatPhone(options)).kind,'blocked');
  assert.equal((await runApprovedChatPhone({approval,device})).status,'unverified');
  device.busy=false;
  const second=await prepareChatPhone(options);
  const abort=new AbortController();abort.abort();
  assert.equal((await runApprovedChatPhone({approval:second,device,signal:abort.signal})).status,'stopped');
  const third=await prepareChatPhone(options);device.enabled=false;
  assert.equal((await runApprovedChatPhone({approval:third,device})).status,'unverified');
  assert.equal(device.started.length+device.opened.length,0);
});

test('follow-up commands reuse the referenced app and retain substantive proposed changes',()=>{
  const prev={app:clock,goal:basicGoal};
  assert.deepEqual(resolveChatPhoneFollowup('先暂停一下',prev), {app:clock.packageName,goal:'暂停秒表'});
  assert.deepEqual(resolveChatPhoneFollowup('再继续计时',prev), {app:clock.packageName,goal:'启动秒表'});
  assert.deepEqual(resolveChatPhoneFollowup('在刚才的应用里将字号改为大号',{app:reader,goal:'找到书架'}),
    {app:reader.packageName,goal:'将字号改为大号'});
  assert.equal(resolveChatPhoneFollowup('暂停一下',{app:reader,goal:'找到书架'}),null);
  assert.equal(resolveChatPhoneFollowup('解释一下秒表是什么',prev),null);
});

test('conversation pauses for permission, re-reads device state and only then awaits a single-use approval',async()=>{
  const device=deviceFor(), seen=[], starts=[];
  device.enabled=false;
  const receipt=await phoneTurn({
    goal:basicGoal,device,modelName:null,signal:new AbortController().signal,
    onStart:async app=>starts.push(app),onProgress:()=>{},
    ask:async pending=>{
      seen.push(pending.kind);
      assert.deepEqual(device.started,[]);
      if(pending.kind==='permission') {device.enabled=true;return {kind:'refresh'};}
      assert.equal(pending.kind,'approval');assert.ok(pending.message.includes(basicGoal));return {kind:'approve'};
    },
  });
  assert.deepEqual(seen,['permission','approval']);assert.deepEqual(starts,[clock]);
  assert.deepEqual(device.applied,[{op:'tap',id:'action'}]);assert.equal(receipt.status,'completed');
});

test('a restored user-approved card prompts again if the recipient model changed',async()=>{
  const device=deviceFor(),goal='把主题设为海蓝色';
  const original=await prepareChatPhone({goal,app:reader.label,device,modelName:'old host · model'});
  assert.equal(original.kind,'approval');
  const seen=[];
  const receipt=await phoneTurn({goal,app:reader.label,device,modelName:'new host · model',
    signal:new AbortController().signal,restoredApproval:original,modelPlanner:()=>assert.fail(),
    onStart:async()=>assert.fail(),onProgress:()=>{},ask:async pending=>{
      seen.push(pending);return {kind:'decline'};
    }});
  assert.equal(seen.length,1);assert.equal(seen[0].modelName,'new host · model');
  assert.equal(receipt.status,'stopped');assert.deepEqual(device.started,[]);
});

test('continuing the conversation while an app choice is pending cannot launch the old app',async()=>{
  const device=deviceFor([clock,otherClock]),controller=new AbortController();
  const receipt=await phoneTurn({goal:basicGoal,device,modelName:null,signal:controller.signal,
    ask:async pending=>{
      assert.equal(pending.kind,'choose');controller.abort();return {kind:'choose',app:clock.packageName};
    },onStart:async()=>assert.fail(),onProgress:()=>{}});
  assert.equal(receipt.status,'stopped');assert.deepEqual(device.started,[]);
});
