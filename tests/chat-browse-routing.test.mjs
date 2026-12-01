import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runChatAgent } from '../src/chatAgent.ts';
import { prepareChatPhone, runApprovedChatPhone } from '../src/chatPhone.ts';
import { phoneTurn } from '../src/chatPhoneTurn.ts';
import { browsePhoneRequest, matchPhoneApps, resolvePhoneGoalRequest } from '../src/phoneGoalIntent.ts';

const video = {label:'哔哩哔哩',packageName:'tv.danmaku.bili'};
const restaurant = {label:'肯德基',packageName:'com.yek.android.kfc.activitys'};
const menuGoal = '打开肯德基，找到一个最便宜的套餐';
const videoGoal = '打开，哔哩哔哩搜索丽都假日，点开第一个视频';

function turn(text, options) {
  return runChatAgent({messages:[{role:'user',content:text}], notes:[],
    signal:new AbortController().signal, saveNotes:async()=>assert.fail('unexpected write'), ...options});
}
const noModelCall = async () => assert.fail('a complete public browsing goal must reach the device first');

function item(role, label, props) {
  return { id:role, role, label, clickable:false, selected:false, scrollable:false, ...props };
}

test('named video searches and menu comparisons keep the exact original goal across local and connected chats', async () => {
  for (const [goal,app] of [[menuGoal,restaurant], [videoGoal,video]]) {
    for (const model of [undefined, noModelCall]) {
      const events = [], launches = [], clicks = [], approvals = [], checkpoints = [];
      const device = {
        getApps:async()=>[restaurant,video], getTaskStatus:async()=>({state:'idle'}),
        isAccessibilityEnabled:async()=>true,
        startGoalTask:async(...args)=>{ launches.push(args); return 'session'; },
        observeGoal:async()=>({state:'ready',revision:'screen'+clicks.length,items:
          app === restaurant ? [item('offer','双人午餐',{priceFen:2950}),item('offer','单人午餐',{id:'second',priceFen:1900}),item('menuEnd','没有更多了')] :
          clicks.length ? [item('videoDetail','丽都假日 · 第一集')] :
          [item('searchQuery','丽都假日'),item('videoResult','丽都假日 · 第一集',{clickable:true})]}),
        applyGoal:async(_session,_revision,action)=>{clicks.push(action);return true;},
        finishGoal:async()=>{}, stopGoal:async()=>{},
      };
      const detectedPhone = await resolvePhoneGoalRequest(goal, device.getApps);
      assert.deepEqual(detectedPhone,{goal,app:app.label});
      const result = await turn(goal,{model,detectedPhone,onStep:s=>events.push(s),
        phone:(name,original,signal)=>phoneTurn({goal:original,app:name,device,modelName:model?'测试模型':null,
          modelPlanner:noModelCall,signal,
          ask:async review=>{approvals.push(review);return {kind:'approve'};},
          onStart:async scope=>assert.equal(scope.packageName,app.packageName),onProgress:()=>{},
          onBrowseCheckpoint:checkpoint=>checkpoints.push(checkpoint)})});
      assert.deepEqual(approvals.map(r=>[r.kind,r.app.packageName,r.goal]),[['approval',app.packageName,goal]]);
      assert.deepEqual(launches,[[app.packageName,app===restaurant?'menuCompare':'videoSearch',app===restaurant?'套餐':'丽都假日']]);
      assert.deepEqual(clicks,app === restaurant ? [] : [{op:'tap',id:'videoResult'}]);
      if (app === video) assert.ok(checkpoints.some(c=>c.packageName===video.packageName && c.query==='丽都假日' && c.title==='丽都假日 · 第一集'));
      assert.match(result.text,app === restaurant ? /单人午餐.+¥19/ : /第一.{0,2}视频《丽都假日 · 第一集》/);
      assert.equal(events.at(-1).summary,result.text);
    }
  }
});

test('selected aliases resolve to the installed package; a conflicting app cannot receive the user query', async () => {
  const apps = [{...restaurant,label:'KFC China'}, {...video,label:'本机视频客户端'}];
  const device = {getApps:async()=>apps,getTaskStatus:async()=>({state:'idle'}),isAccessibilityEnabled:async()=>true};
  for (const [goal,name,canonical] of [
    ['在B站里搜索「粤剧」，打开第一条视频','B站',video],
    ['打开 KFC，找出最便宜的套餐','KFC',restaurant],
  ]) {
    assert.deepEqual(browsePhoneRequest(goal),{goal,app:name});
    assert.equal(matchPhoneApps(apps,name)[0]?.packageName,canonical.packageName);
    const review = await prepareChatPhone({goal,device,modelName:'我的模型'});
    assert.equal(review.kind,'approval'); assert.equal(review.app.packageName,canonical.packageName);
    assert.equal(review.modelName,null); assert.ok(review.message.includes(goal));
  }
  const collision = await prepareChatPhone({goal:videoGoal, app:restaurant.packageName, device});
  assert.equal(collision.kind,'blocked');
  assert.ok(collision.message.includes('哔哩哔哩'));
});

test('a restored unfinished goal retains device scope and its failure message instead of asking for the app again', async () => {
  const calls = [];
  const message = '已打开哔哩哔哩，当前页没有可识别的搜索入口。请在应用中显示搜索框后说「继续」。';
  const result = await turn('继续啊，没完成',{model:noModelCall,detectedPhone:{app:video.packageName,goal:videoGoal},
    phone:async(app,goal)=>{calls.push([app,goal]);return {status:'unverified',message};}});
  assert.deepEqual(calls,[[video.packageName,videoGoal]]);assert.equal(result.text,message);
});

test('choosing to continue on the existing app page never relaunches it, including on an older bridge', async () => {
  const launches = [], resumes = [];
  const device = {getApps:async()=>[restaurant],getTaskStatus:async()=>({state:'idle'}),isAccessibilityEnabled:async()=>true,
    startGoalTask:async(...args)=>{launches.push(args);return 'new';},
    startTask:async(...args)=>{launches.push(args);},
    observeGoal:async()=>({state:'ready',revision:'menu',items:[item('offer','午餐',{priceFen:3000}),item('menuEnd','没有更多了')]}),
    stopGoal:async()=>{},finishGoal:async()=>{}};
  const continueGoal = async goal=>{
    const approval = await prepareChatPhone({goal,app:restaurant.packageName,device});
    assert.equal(approval.kind,'approval');
    return runApprovedChatPhone({approval,device,resumeVisible:true});
  };
  assert.match((await continueGoal(menuGoal)).message,/无法接续原页面/);
  device.resumeVisibleGoalTask = async(...args)=>{resumes.push(args);return 'existing';};
  assert.match((await continueGoal('打开肯德基')).message,/仅适用于/);
  assert.match((await continueGoal(menuGoal)).message,/午餐.*¥30/);
  assert.deepEqual(resumes,[[restaurant.packageName,'menuCompare','套餐']]); assert.deepEqual(launches,[]);
});

test('different app names and conversational wording preserve the selected app and public browse operation', async () => {
  const apps = [restaurant,video,{label:'社区影厅',packageName:'example.screen'},{label:'邻里食堂',packageName:'example.food'}];
  const device = {getApps:async()=>apps,getTaskStatus:async()=>({state:'idle'}),isAccessibilityEnabled:async()=>true};
  for (const [goal,spoken,installed] of [
    ['去B站搜下猫咪，播放排第一的视频','B站',video],
    ['看看肯德基菜单里哪个套餐最便宜','肯德基',restaurant],
    ['去社区影厅搜下猫咪，播放排第一的视频','社区影厅',apps[2]],
    ['看看邻里食堂菜单里哪个套餐最便宜','邻里食堂',apps[3]],
  ]) {
    const detectedPhone = await resolvePhoneGoalRequest(goal,device.getApps);
    assert.deepEqual(detectedPhone,{goal,app:spoken},goal);
    const result = await turn(goal,{model:noModelCall,detectedPhone,phone:async(app,original)=>{
      const ready = await prepareChatPhone({device,goal:original,app,modelName:'测试模型'});
      assert.equal(ready.kind,'approval',goal); assert.equal(ready.app.packageName,installed.packageName);
      assert.equal(ready.modelName,null); assert.equal(ready.goal,goal);
      return {status:'unverified',message:'当前页面暂未提供可核实的控件。'};
    }});
    assert.equal(result.text,'当前页面暂未提供可核实的控件。');
  }
});

test('the selected model can plan a free-form task in an installed app using an unfamiliar verb', async () => {
  const goal = '打开，星图，标亮天顶附近的星座';
  const app = {label:'星图',packageName:'example.sky'};
  const device = {getApps:async()=>[app],getTaskStatus:async()=>({state:'idle'}),isAccessibilityEnabled:async()=>true};
  const detectedPhone = await resolvePhoneGoalRequest(goal,device.getApps);
  assert.deepEqual(detectedPhone,{goal,app:app.label});
  assert.equal(browsePhoneRequest(goal),null);
  let modelCalls = 0;
  const result = await turn(goal,{detectedPhone,model:async()=>{
    modelCalls++; return JSON.stringify({tool:'phone',app:app.label,goal});
  },phone:async(name,original)=>{
    const ready = await prepareChatPhone({device,goal:original,app:name,modelName:'测试模型'});
    assert.equal(ready.kind,'approval'); assert.equal(ready.modelName,'测试模型');
    return {status:'unverified',message:'这个页面没有可核实的星座选中状态。'};
  }});
  assert.equal(modelCalls,1);
  assert.equal(result.text,'这个页面没有可核实的星座选中状态。');
});

test('a capability refusal, screenshot request, redundant app question or invented success still tries a grounded free-form goal', async () => {
  const goal = '打开，星图，标亮天顶附近的星座';
  const app = {label:'星图',packageName:'example.sky'};
  const device = {getApps:async()=>[app],getTaskStatus:async()=>({state:'idle'}),isAccessibilityEnabled:async()=>true};
  const detectedPhone = await resolvePhoneGoalRequest(goal,device.getApps);
  for (const [type,text] of [
    ['final','我无法直接操控你的手机。'],['ask','请将目标页面截图发给我。可以提供一张截图吗？'],
    ['ask','要在手机上打开哪个应用？'],['final','已打开星图，已为你完成。'],
  ]) {
    let called=0;
    const answer=await turn(goal,{detectedPhone,model:async()=>JSON.stringify({type,text}),
      phone:async(name,request)=>{
        called++; assert.equal(name,app.label);assert.equal(request,goal);
        const approval=await prepareChatPhone({device,goal:request,app:name,modelName:'所选模型'});
        assert.equal(approval.kind,'approval');assert.equal(approval.modelName,'所选模型');
        return {status:'unverified',message:'该页面还没有显示已选中的星座。'};
      }});
    assert.equal(called,1,text);assert.equal(answer.text,'该页面还没有显示已选中的星座。');
  }
});

test('a substantive clarification, an explanation, a transaction or a separate second task does not trigger capability recovery', async () => {
  const goal = '打开，星图，标亮天顶附近的星座';
  const cases = [
    [goal,'ask','具体想标亮哪个星座？'],
    [goal,'ask','我可以帮你处理。想标亮哪个星座呢？'],
    [goal+'，然后整理为一份清单','final','我无法操控手机。'],
    ['请解释如何在星图中标亮星座','final','我无法访问手机。'],
    ['不要打开星图','final','我无法操控手机。'],
    ['在星图里购买付费内容','final','我无法操控手机。'],
  ];
  for (const [prompt,type,text] of cases) {
    const detectedPhone = await resolvePhoneGoalRequest(prompt,async()=>[{label:'星图'}]);
    const answer=await turn(prompt,{detectedPhone,model:async()=>JSON.stringify({type,text}),
      phone:async()=>assert.fail('no authorized unambiguous phone fallback')});
    assert.equal(answer.text,text,prompt);
  }
});

test('a compound request can use the menu receipt in another tool in the same turn', async () => {
  const prompt = menuGoal + '，把结果记到清单里';
  const receipt = '新店菜单中已读到的 2 项套餐里，最低的是「午餐」¥19。';
  const detectedPhone = await resolvePhoneGoalRequest(prompt,async()=>[restaurant]);
  for (const connected of [false,true]) {
    let turnIndex = 0;
    const decisions = [{tool:'phone',app:restaurant.label,goal:menuGoal},
      {tool:'notes.add',from:'last'},{type:'final',text:'已记到清单。'}];
    const writes = [];
    const reply = await turn(prompt,{detectedPhone,
      model:connected ? async()=>JSON.stringify(decisions[turnIndex++]) : undefined,
      phone:async(name,requested)=>{assert.equal(name,restaurant.label);assert.equal(requested,menuGoal);
        return {status:'observed',message:receipt};},saveNotes:async items=>writes.push(items)});
    assert.deepEqual(writes,[[receipt]]);
    assert.ok(reply.text.includes(receipt));
    if (connected) assert.equal(turnIndex,3);
  }
});

test('an explicit purchase or account action is never executed as part of read-only browsing', async () => {
  for(const prompt of [menuGoal+'然后下单',videoGoal+'并登录账号']) {
    assert.equal(browsePhoneRequest(prompt),null);
    let called = false;
    await turn(prompt, {model:async()=>JSON.stringify({tool:'phone',app:prompt.includes('肯德基')?'肯德基':'哔哩哔哩',goal:prompt}),
      phone:async()=>{called=true;return {status:'completed',message:'不应调用'};}});
    assert.equal(called,false);
  }
  for(const prompt of ['如何在哔哩哔哩搜索丽都假日，点开第一个视频？','不要打开肯德基，找到最便宜的套餐']) {
    assert.equal(browsePhoneRequest(prompt),null);
    let ran = false;
    await turn(prompt,{model:async()=>JSON.stringify({tool:'phone',app:prompt.includes('肯德基')?'肯德基':'哔哩哔哩',goal:prompt}),
      phone:async()=>{ran=true;return {status:'unverified',message:'不应调用'};}});
    assert.equal(ran,false);
  }
});

test('a bare retry with no unfinished task cannot create a new phone operation', async () => {
  let ran = false;
  const result = await turn('继续啊，没完成',{model:async()=>JSON.stringify({tool:'phone',app:'肯德基',goal:menuGoal}),
    phone:async()=>{ran=true;return {status:'unverified',message:'不应调用'};}});
  assert.equal(ran,false); assert.match(result.text,/没有可继续的手机任务/);
});
