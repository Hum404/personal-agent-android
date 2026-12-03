import test from 'node:test';
import assert from 'node:assert/strict';
import {extractReminderTime,resolveReminderTime} from '../src/reminderTime.ts';

const instant = new Date(2026,11,3,10,15,7);
const local = (d,h,m = 0,s = 0) => new Date(2026,11,d,h,m,s).getTime();

test('extracts the one dated reminder from ordinary speech and leaves its text intact',()=>{
  assert.deepEqual(extractReminderTime('明天下午四点提醒我还书'),{when:'明天下午四点',rest:'提醒我还书',ambiguous:false});
  assert.equal(extractReminderTime('提醒我还书，明天 16:00').when,'明天 16:00');
  assert.equal(extractReminderTime('把还书推迟半个小时').when,'推迟半个小时');
  assert.equal(extractReminderTime('今天十二点和明晚八点分别提醒我').ambiguous,true);
  assert.equal(extractReminderTime('每天早晨8点提醒我还书').ambiguous,true);
  assert.equal(extractReminderTime('我还有哪些提醒').when,'');
  assert.equal(extractReminderTime('2 分钟后提醒我关水').when,'2 分钟后');
  for(const mixed of ['1.5小时后','三百二十分钟后','一小时十分钟后'])
    assert.ok(extractReminderTime(mixed+'提醒我关水').ambiguous);
});

test('Chinese civil dates and times retain local calendar semantics',()=>{
  for (const [when,wanted] of [
    ['明天下午四点',local(4,16)],['星期六上午八点半',local(5,8,30)],['下周一晚上八点一刻',local(7,20,15)],
    ['2026-12-06 15:36:09',local(6,15,36,9)],['明晚十点三刻',local(4,22,45)],['大后天下午四点',local(6,16)],
    ['今晚十二点',local(4,0)],['后天凌晨十二点',local(5,0)],['今天13:00',local(3,13)],
  ]) assert.deepEqual(resolveReminderTime(when,instant),{dueAt:wanted},when);
  for (const when of ['明天下午','明天五点','2026-02-30 14:00','昨天下午三点','今天上午八点','明天25:00','每天十二点','现在','下午二十六点'])
    assert.ok(resolveReminderTime(when,instant).error,when);
});

test('rescheduling inherits the existing day and time of day unless overwritten',()=>{
  const old = new Date(local(4,16,30));
  for (const [when,wanted] of [
    ['五点',local(4,17)],['05:00',local(4,5)],['后天',local(5,16,30)],['后天上午六点',local(5,6)],
    ['往后推半个小时',local(4,17)],['提前一小时',local(4,15,30)],['往前挪两天',null],
  ]) {
    const result = resolveReminderTime(when,instant,old);
    if (wanted === null) assert.ok(result.error); else assert.deepEqual(result,{dueAt:wanted},when);
  }
  assert.deepEqual(resolveReminderTime('五点',instant,new Date(local(4,8))),{dueAt:local(4,5)});
});

test('accepts elapsed time from now without inventing a default reminder time',()=>{
  for (const [when,ms] of [['一分钟后',60_000],['30秒后',30_000],['半小时后',1_800_000],['一个半小时以后',5_400_000],['两天之后',172_800_000]])
    assert.deepEqual(resolveReminderTime(when,instant),{dueAt:instant.getTime()+ms},when);
  for (const when of ['零分钟后','推迟半小时','一分钟前','']) assert.ok(resolveReminderTime(when,instant).error,when);
});

test('clarifying date, hour or period retains the other components',async()=>{
  const {completeReminderTime:complete} = await import('../src/reminderTime.ts');
  for (const [pending,answer,want] of [
    ['明天下午','四点','明天下午四点'],['明天五点','下午','明天下午五点'],['明天','下午四点','明天下午四点'],
    ['明天下午五点','上午','明天上午五点'],['今天上午五点','明天','明天上午五点'],['明天下午','14:30','明天14:30'],
    ['明天下午','后天上午八点','后天上午八点'],['明天','半小时后','半小时后'],['今早','明晚八点','明天晚上八点'],
  ]) assert.equal(complete(pending,answer),want);
});

test('detects daylight-saving gaps and repeated local times',()=>{
  const previousZone = process.env.TZ;
  try {
    process.env.TZ = 'America/New_York';
    const base = new Date('2027-03-01T13:00:00Z');
    const [gap,earlier,twice,later] = ['2027-03-14 02:30','2027-03-14 03:30','2027-11-07 01:30','2027-11-07 02:30']
      .map(t=>resolveReminderTime(t,base));
    assert.ok(gap.error);assert.equal(earlier.dueAt,Date.parse('2027-03-14T07:30:00Z'));
    assert.ok(twice.error);assert.equal(later.dueAt,Date.parse('2027-11-07T07:30:00Z'));
  } finally {
    if (previousZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousZone;
  }
});
