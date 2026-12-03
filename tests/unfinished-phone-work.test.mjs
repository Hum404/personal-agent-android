import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupPhoneWork, unfinishedPhoneWork } from '../src/unfinishedPhoneWork.ts';
import { restoreConversation } from '../src/chatTaskTypes.ts';

function makeChat(id,goal,app,status='failed') {
  return { id,title:app,updatedAt:1,messages:[{role:'assistant',text:'门店尚未选择。',id:'last',task:{
    prompt:goal,status,steps:[],phone:{app:{label:app,packageName:'app.'+id},goal,reason:'门店尚未选择。',
    outcome:status==='completed'?'verified':'failed'}}}] };
}

test('a new chat can resume the original phone task and recover the app and goal',()=>{
  const kfc=makeChat('a','打开肯德基，找到一个最便宜的套餐','肯德基');
  const bili=makeChat('b','在哔哩哔哩搜索丽都假日，点开第一个视频','哔哩哔哩');
  const jobs=unfinishedPhoneWork([kfc,bili]);
  assert.deepEqual(lookupPhoneWork('继续上次肯德基那个',jobs,true).jobs,[jobs[0]]);
  assert.deepEqual(lookupPhoneWork('还有哪些事没办完？',jobs,false).jobs,jobs);
  assert.deepEqual(lookupPhoneWork('继续啊，没完成',jobs,true).jobs,jobs);
  const refs=jobs.map(({chatId,messageId})=>({chatId,messageId}));
  const choice=restoreConversation({id:'choices',title:'未办完',updatedAt:1,
    messages:[{id:'m',role:'assistant',text:'选一项',workChoices:refs}]}).messages[0];
  assert.deepEqual(lookupPhoneWork('第二个',jobs,false,choice.workChoices).jobs,[jobs[1]]);
  assert.equal(lookupPhoneWork('帮我写一封信',jobs,false,choice.workChoices),null);
  assert.deepEqual(lookupPhoneWork('第一个',[jobs[1]],false,choice.workChoices).jobs,[]);
});

test('a later success or explicit cancellation retires a previously unfinished task',()=>{
  const c=makeChat('a','找到最便宜的套餐','肯德基');
  const successful=makeChat('a','找到最便宜的套餐','肯德基','completed').messages[0];
  c.messages.push({...successful,id:'again'});
  assert.deepEqual(unfinishedPhoneWork([c]),[]);
  c.messages[1]={...c.messages[0],id:'stopped',text:'已取消这次操作。'};
  assert.deepEqual(unfinishedPhoneWork([c]),[]);
});
