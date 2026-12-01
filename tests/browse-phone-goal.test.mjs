import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';
import { parseBrowseGoal } from '../src/browsePhoneGoal.ts';
import { describePhoneGoal, runPhoneGoal } from '../src/phoneGoal.ts';

const bilibili = {goal:'打开，哔哩哔哩搜索丽都假日，点开第一个视频',appLabel:'哔哩哔哩',packageName:'tv.danmaku.bili'};
const kfc = {goal:'打开肯德基，找到一个最便宜的套餐',appLabel:'肯德基',packageName:'com.yek.android.kfc.activitys'};
const row = (id,role,label,extra={}) => ({
  id,role,label,selected:false,scrollable:role==='menuList',
  clickable:['searchEntry','queryField','submitSearch','videoResult','menuEntry','comboCategory'].includes(role),...extra,
});
const detailTitle='周末游丽都：街景记录';
const field=selected=>row('field','queryField','搜索框',{selected,clickable:!selected});
const confirmedQuery=row('match','searchQuery','丽都假日');
const tap=id=>({op:'tap',id});
const offer=(id,name,cents)=>row(id,'offer',name,{priceFen:cents});
const category=(id,name,selected=false)=>row(id,'comboCategory',name,{selected});

let monotonicMs;
beforeEach(t => {
  monotonicMs = 0;
  t.mock.method(performance,'now',()=>monotonicMs);
});

function bridge(pages, accept) {
  let view=0;
  const state = {opened:[],actions:[],finished:[],stopped:[]};
  const iface = {
    startGoalTask: async (...args)=>(state.opened.push(args),'session'),
    observeGoal: async id=> { monotonicMs+=350;assert.equal(id,'session'); return {state:'ready',revision:'rev'+view,items:pages[view]}; },
    applyGoal: async (id,revision,command)=> {
      assert.equal(id,'session'); assert.equal(revision,'rev'+view);
      state.actions.push(command);
      if (accept && !accept(command,view)) return false;
      if (view+1 < pages.length) view++;
      return true;
    },
    finishGoal: async (id,msg)=>{assert.equal(id,'session');state.finished.push(msg);},
    stopGoal: async id=>state.stopped.push(id),
  };
  return {state,iface};
}

test('whole spoken request determines the selected-app browse scope and excludes unrelated actions',()=>{
  for (const [goal,app,mode,target] of [
    [bilibili.goal,'哔哩哔哩','videoSearch','丽都假日'],['在B站里搜索「粤剧」，打开第一条视频','哔哩哔哩','videoSearch','粤剧'],
    ['给我使用 B站：搜索岩石并打开首个视频','bilibili','videoSearch','岩石'],
    ['去B站搜下猫咪，播放排第一的视频','B站','videoSearch','猫咪'],
    ['看看肯德基菜单里哪个套餐最便宜','KFC','menuCompare','套餐'],
    [kfc.goal,'肯德基','menuCompare','套餐'],['打开 KFC，找出最便宜的套餐','肯德基','menuCompare','套餐'],
    ['在样例餐馆里看看哪个套餐最便宜？','样例餐馆','menuCompare','套餐'],
  ]) assert.deepEqual(parseBrowseGoal(goal,app),{mode,target,checkOnly:false});
  for (const [goal,app] of [
    [bilibili.goal,'另一个 App'],[kfc.goal,'时钟'],['在B站搜索粤剧，点开第一个视频并关注','B站'],
    ['打开肯德基，买一个最便宜的套餐','肯德基'],['打开肯德基，找到一个最便宜的套餐再下单','肯德基'],
    ['搜索两个视频','B站'],['找一个最便宜的套餐然后转账','肯德基'],
  ]) assert.equal(parseBrowseGoal(goal,app),null);
  assert.equal(describePhoneGoal(kfc.goal,kfc.appLabel,kfc.packageName).mode,'menuCompare');
});

test('searches exact query, opens actual first card, verifies detail separately, bypasses cloud',async()=>{
  const pages=[[row('enter','searchEntry','搜索')],[field(false)],[field(true),row('submit','submitSearch','搜索')],
    [confirmedQuery,row('first','videoResult',detailTitle)],[row('title','videoDetail',detailTitle)]];
  const {state,iface}=bridge(pages);
  const result=await runPhoneGoal({...bilibili,bridge:iface,modelPlanner:()=>{throw new Error('no cloud');},shareControls:false});
  assert.equal(result.status,'completed');assert.match(result.message,/周末游丽都/);
  assert.deepEqual(state.opened,[[bilibili.packageName,'videoSearch','丽都假日']]);
  assert.deepEqual(state.actions,['enter','field','submit','first'].map(tap));
  assert.deepEqual(result.browseCheckpoint,{mode:'videoSearch',packageName:bilibili.packageName,query:'丽都假日',title:detailTitle});
  assert.equal(state.finished.length,1);assert.equal(state.stopped.length,0);
});

test('wrong query, unproved title, duplicate IDs and multiple possible first cards never imply completion',async()=>{
  const cases = [
    {pages:[[row('other','searchQuery','别的搜索词'),row('first','videoResult',detailTitle)]],actions:0},
    {pages:[[confirmedQuery,row('first','videoResult',detailTitle),row('next','videoResult','另一个视频')]],actions:0},
    {pages:[[confirmedQuery,row('dup','videoResult',detailTitle),row('dup','searchEntry','搜索')]],actions:0},
    {pages:[[confirmedQuery,row('first','videoResult',detailTitle)],[row('title','videoDetail','另一个视频')]],actions:1},
    {pages:[[row('detail','videoDetail',detailTitle)]],actions:0},
  ];
  for(const {pages,actions} of cases) {
    const {state,iface}=bridge(pages);
    const result=await runPhoneGoal({...bilibili,bridge:iface});
    assert.equal(result.status,'unverified');assert.equal(state.actions.length,actions);
    assert.equal(!!result.browseCheckpoint,actions>0);
    assert.equal(state.stopped.length,1);assert.equal(state.finished.length,0);
  }
});

test('a persisted first-card receipt verifies a reopened detail or reacquires only the same query and title',async()=>{
  const receipt={mode:'videoSearch',query:'丽都假日',title:detailTitle,packageName:bilibili.packageName};
  let fixture=bridge([[row('title','videoDetail',detailTitle)]]);
  let result=await runPhoneGoal({...bilibili,bridge:fixture.iface,resumeBrowse:receipt});
  assert.equal(result.status,'completed');assert.deepEqual(fixture.state.actions,[]);
  fixture=bridge([[confirmedQuery,row('first','videoResult','推荐了一个新视频')]]);
  result=await runPhoneGoal({...bilibili,bridge:fixture.iface,resumeBrowse:receipt});
  assert.equal(result.status,'unverified');assert.match(result.message,/标题已经变化/);assert.deepEqual(fixture.state.actions,[]);
  fixture=bridge([[row('title','videoDetail',detailTitle)]]);
  result=await runPhoneGoal({...bilibili,bridge:fixture.iface,resumeBrowse:{...receipt,packageName:'another.app'}});
  assert.equal(result.status,'unverified');
  fixture=bridge([[confirmedQuery,row('first','videoResult',detailTitle)]]);
  result=await runPhoneGoal({...bilibili,bridge:fixture.iface,resumeBrowse:receipt});
  assert.equal(result.status,'unverified');assert.deepEqual(fixture.state.actions,[]);
  fixture=bridge([[field(true),row('submit','submitSearch','搜索')],[confirmedQuery,row('first','videoResult',detailTitle)],
    [row('title','videoDetail',detailTitle)]]);
  result=await runPhoneGoal({...bilibili,bridge:fixture.iface,resumeBrowse:receipt});
  assert.equal(result.status,'completed');assert.deepEqual(fixture.state.actions,[tap('submit'),tap('first')]);
});

test('compares explicit paired integer-fen prices across visible pages and multiple combo categories',async()=>{
  const pages=[
    [row('menu','menuEntry','菜单')],
    [category('a','超值套餐'),category('b','双人套餐')],
    [category('a','超值套餐',true),category('b','双人套餐'),offer('p','香辣套餐',2190),row('start','menuStart','当前列表开头'),row('list','menuList','套餐列表')],
    [category('a','超值套餐',true),category('b','双人套餐'),offer('q','鸡肉套餐',1990),row('end','menuEnd','当前列表末尾')],
    [category('a','超值套餐'),category('b','双人套餐',true),offer('r','双人汉堡套餐',2990),
      row('start','menuStart','当前列表开头'),offer('fake','无有效价格',1.5),offer('free','不可比较',0),row('checkout','button','立即购买'),row('end','menuEnd','当前列表末尾')],
  ];
  const {state,iface}=bridge(pages);
  const result=await runPhoneGoal({...kfc,bridge:iface});
  assert.equal(result.status,'completed');assert.match(result.message,/3 项/);assert.match(result.message,/鸡肉套餐.*¥19\.90/);
  assert.deepEqual(state.actions,[tap('menu'),tap('a'),{op:'scroll',id:'list',direction:'down'},tap('b')]);
  assert.deepEqual(state.opened,[[kfc.packageName,'menuCompare','套餐']]);
});

test('keeps partial facts and presents a specific store-selection or native failure reason',async()=>{
  let fixture=bridge([[row('hint','browseHint','请先在肯德基选择门店。')]]);
  let result=await runPhoneGoal({...kfc,bridge:fixture.iface});
  assert.equal(result.status,'unverified');assert.match(result.message,/选择门店/);
  fixture=bridge([[offer('x','鱼排套餐',1750),offer('y','鸡肉套餐',1750),row('start','menuStart','当前列表开头'),row('end','menuEnd','当前列表末尾')]]);
  result=await runPhoneGoal({...kfc,bridge:fixture.iface});
  assert.equal(result.status,'completed');assert.match(result.message,/并列最低.*鱼排套餐.*鸡肉套餐.*17\.50/);
  fixture=bridge([]);
  fixture.iface.observeGoal=async()=>({state:'stopped',revision:'',items:[],message:'已离开目标应用或打开其他窗口，导航已停止。'});
  result=await runPhoneGoal({...bilibili,bridge:fixture.iface});
  assert.equal(result.status,'unverified');assert.match(result.message,/已离开目标应用/);
});

test('a continued menu scan retains earlier offers, identifies their age and supersedes a changed price',async()=>{
  const first=await runPhoneGoal({...kfc,bridge:bridge([[offer('x','甲套餐',1750),
    row('lim','menuLimit','部分价格含条件或有多个标价，未参与比较。')]]).iface});
  assert.equal(first.status,'observed');assert.match(first.message,/条件价/);assert.equal(first.partial,true);
  const lastPage=[offer('y','乙套餐',2100),row('end','menuEnd','当前列表末尾')];
  let result=await runPhoneGoal({...kfc,resumeBrowse:first.browseCheckpoint,bridge:bridge([lastPage]).iface});
  assert.equal(result.status,'observed');assert.match(result.message,/其中最低的是「乙套餐」.*21.*上次另读到 1 项.*甲套餐.*17\.50/);
  result=await runPhoneGoal({...kfc,resumeBrowse:first.browseCheckpoint,bridge:bridge([[...lastPage,offer('z','甲套餐',2500)]]).iface});
  assert.match(result.message,/最低的是「乙套餐」.*21/);assert.doesNotMatch(result.message,/17\.50/);
  const wrongPackage={...first.browseCheckpoint,packageName:'other.app'};
  result=await runPhoneGoal({...kfc,resumeBrowse:wrongPackage,bridge:bridge([lastPage]).iface});
  assert.equal(result.status,'observed');assert.doesNotMatch(result.message,/甲套餐/);
});

test('a stale frame or abort between observation and execution prevents the tap',async()=>{
  const fixture=bridge([]);
  const ctrl=new AbortController();let reads=0;
  fixture.iface.observeGoal=async()=>{
    reads++;
    if(reads===4) ctrl.abort();
    return {state:'ready',revision:'r'+reads,items:[row('e','searchEntry','搜索')]};
  };
  const r=await runPhoneGoal({...bilibili,bridge:fixture.iface,signal:ctrl.signal});
  assert.equal(r.status,'stopped');assert.deepEqual(fixture.state.actions,[]);assert.deepEqual(fixture.state.stopped,['session']);
});

test('replaces an older price within one session and checkpoints stable menu observations',async()=>{
  const pageOne=[offer('a','甲套餐',1590),row('start','menuStart','当前列表开头'),row('list','menuList','套餐列表')];
  const pageTwo=[offer('a','甲套餐',2090),offer('b','乙套餐',1890),row('end','menuEnd','当前列表末尾')];
  const saved=[];
  const result=await runPhoneGoal({...kfc,bridge:bridge([pageOne,pageTwo]).iface,onBrowseCheckpoint:value=>saved.push(value)});
  assert.equal(result.status,'completed');assert.match(result.message,/最低的是「乙套餐」.*18\.90/);
  assert.equal(saved.length,2);assert.equal(saved[1].offers.length,2);
  assert.doesNotMatch(JSON.stringify(saved[1]),/1590/);
  const onlyBottom=await runPhoneGoal({...kfc,bridge:bridge([pageTwo]).iface});
  assert.equal(onlyBottom.status,'observed');assert.equal(onlyBottom.partial,true);assert.match(onlyBottom.message,/列表开头/);
});

test('chooses the public menu then pickup by unique preference, and keeps homepage promos out of the comparison',async()=>{
  const entry=(id,label)=>row(id,'menuEntry',label);
  const homepage=[entry('phone','手机点餐'),entry('eat','堂食'),entry('pickup','到店自取'),offer('promo','首页展示套餐',100)];
  const menuPage=[offer('meal','烤鸡套餐',2390),row('start','menuStart','当前列表开头'),row('end','menuEnd','当前列表末尾')];
  for (const [entries,id,label] of [
    [[...homepage,entry('menu','查看菜单')],'menu','查看菜单'],
    [homepage,'pickup','到店自取'],
    [[entry('delivery','外送到家'),entry('store','门店自取'),entry('coffee','点K咖啡')],'store','门店自取'],
  ]) {
    const fixture=bridge([entries,menuPage]);
    const result=await runPhoneGoal({...kfc,bridge:fixture.iface});
    assert.deepEqual(fixture.state.actions,[tap(id)]);assert.equal(result.status,'completed');
    assert.ok(result.message.includes('从「'+label+'」进入菜单'));assert.match(result.message,/烤鸡套餐.*23\.90/);
    assert.doesNotMatch(result.message,/首页展示套餐/);
  }
  const ambiguous=bridge([[entry('eat','堂食'),entry('phone','手机点餐')]]);
  const result=await runPhoneGoal({...kfc,bridge:ambiguous.iface});
  assert.deepEqual(ambiguous.state.actions,[]);assert.equal(result.status,'unverified');
  assert.match(result.message,/多个菜单入口.*堂食.*手机点餐/);
  const unrelated=bridge([[entry('delivery','外送到家'),entry('coffee','点K咖啡')]]);
  assert.equal((await runPhoneGoal({...kfc,bridge:unrelated.iface})).status,'unverified');
  assert.deepEqual(unrelated.state.actions,[]);
});

test('store and consent interruptions cannot trigger a store choice, purchase or consent on retry',async()=>{
  const receipt={mode:'menuCompare',packageName:kfc.packageName,limited:false,truncated:false,offers:[{name:'上次套餐',priceFen:1900}]};
  const storePage=[row('hint','browseHint','请先选择门店。'),row('select','menuEntry','到店自取'),offer('promo','临时标价套餐',100)];
  const forgeries=['同意','付款','结算','切换门店','确认自取订单'].map((label,i)=>row('x'+i,'menuEntry',label));
  for(const page of [storePage,forgeries]) {
    const fixture=bridge([page]);
    const result=await runPhoneGoal({...kfc,bridge:fixture.iface,resumeBrowse:receipt});
    assert.equal(result.status,'unverified');assert.deepEqual(fixture.state.actions,[]);
    assert.match(result.message,/上次套餐/);assert.doesNotMatch(result.message,/临时标价套餐/);
  }
});

test('waits through a real-length cold start and a 32-second splash until the visible privacy decision arrives',async()=>{
  const fixture=bridge([]);
  const progress=[];
  const loading=row('splash','browseLoading','应用仍停在启动页，尚未显示菜单。');
  const dialog=row('privacy','browseHint','应用正在显示隐私政策，提供「不同意，仅浏览」和「同意」。请在应用中自行选择，再回到 Ada 说「继续」。');
  let reads=0;
  fixture.iface.observeGoal=async()=>{
    reads++;
    monotonicMs+=100;
    if(monotonicMs<7000) return {state:'waiting',items:[],revision:''};
    if(monotonicMs<13500) return {state:'ready',items:[],revision:'empty'};
    if(monotonicMs<32600) return {state:'ready',items:[loading],revision:'splash'};
    return {state:'ready',items:[dialog],revision:'privacy'};
  };
  const result=await runPhoneGoal({...kfc,bridge:fixture.iface,onProgress:s=>progress.push(s)});
  assert.equal(result.status,'unverified');assert.match(result.message,/隐私政策.*不同意，仅浏览/);
  assert.deepEqual(fixture.state.actions,[]);assert.ok(reads>310);assert.ok(monotonicMs<33100);
  assert.ok(progress.some(s=>s.includes('启动页')));
});

test('bounds a permanently visible splash by elapsed time and identifies the actual last view',async()=>{
  const fixture=bridge([[row('splash','browseLoading','应用仍停在启动页，尚未显示菜单。')]]);
  const result=await runPhoneGoal({...kfc,bridge:fixture.iface});
  assert.equal(result.status,'unverified');assert.match(result.message,/肯德基.*启动页.*未显示菜单/);
  assert.deepEqual(fixture.state.actions,[]);assert.ok(monotonicMs>=50_000 && monotonicMs<51_000);
});

test('after entering the menu it waits for the confirmed target view instead of clicking the preceding frame twice',async()=>{
  const fixture=bridge([]);
  let acceptedAt;
  const home=[row('menu','menuEntry','菜单')];
  const menu=[offer('meal','单人烤肉套餐',1990),row('top','menuStart','当前列表开头'),row('end','menuEnd','当前列表末尾')];
  fixture.iface.observeGoal=async()=>{
    monotonicMs+=350;
    const loaded=acceptedAt!==undefined && monotonicMs-acceptedAt>=20_000;
    return {state:'ready',items:loaded ? menu : home,revision:loaded ? 'menu' : 'home'};
  };
  fixture.iface.applyGoal=async(_session,rev,action)=>{
    assert.equal(rev,'home');assert.equal(acceptedAt,undefined);assert.deepEqual(action,tap('menu'));acceptedAt=monotonicMs;return true;
  };
  const result=await runPhoneGoal({...kfc,bridge:fixture.iface});
  assert.equal(result.status,'completed');assert.match(result.message,/单人烤肉套餐.*19\.90/);
  assert.equal(result.steps,1);
});

test('explicit resume arms exactly once and reads the existing page; the next ordinary turn still uses the launcher',async()=>{
  const receipt={mode:'videoSearch',packageName:bilibili.packageName,query:'丽都假日',title:detailTitle};
  const fixture=bridge([[row('title','videoDetail',detailTitle)]]);
  const attempts=[],messages=[];
  fixture.iface.resumeVisibleGoalTask=async(...args)=>{attempts.push(args);return 'session';};
  const opts={...bilibili,bridge:fixture.iface,resumeBrowse:receipt};
  const resumed=await runPhoneGoal({...opts,resumeVisible:true,onProgress:m=>messages.push(m)});
  assert.equal(resumed.status,'completed');
  assert.deepEqual(attempts,[[bilibili.packageName,'videoSearch','丽都假日']]);
  assert.match(messages[0],/哔哩哔哩.*刚才的页面.*最近任务/);
  assert.deepEqual(fixture.state.opened,[]);assert.deepEqual(fixture.state.actions,[]);
  const normal=await runPhoneGoal(opts);
  assert.equal(normal.status,'completed');assert.equal(attempts.length,1);
  assert.deepEqual(fixture.state.opened,[[bilibili.packageName,'videoSearch','丽都假日']]);
});

test('an unavailable, rejected or invalid resume cannot silently launch the app',async()=>{
  const sample=bridge([]);
  let resumes=0;
  for(const resume of [
    undefined,
    async()=>{resumes++;throw new Error('原来的页面已关闭。');},
    async()=>{resumes++;return '';},
  ]) {
    sample.iface.resumeVisibleGoalTask=resume;
    const r=await runPhoneGoal({...kfc,bridge:sample.iface,resumeVisible:true});
    assert.equal(r.status,'unverified');assert.equal(r.steps,0);
    assert.deepEqual(sample.state.opened,[]);assert.deepEqual(sample.state.actions,[]);
  }
  const other=await runPhoneGoal({goal:'打开时钟的秒表页',packageName:'example.clock',appLabel:'时钟',
    bridge:sample.iface,resumeVisible:true});
  assert.equal(other.status,'unverified');assert.equal(resumes,2);assert.deepEqual(sample.state.opened,[]);
});
