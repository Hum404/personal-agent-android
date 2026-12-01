import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CalendarHistoryWriteError, CalendarSaveError, readCalendarAccess, reviewedCalendarSave, localEventTime } from '../src/chatCalendar.ts';

const action = { type: 'calendar', title: '读书会', start: '2030-06-10T12:00:00+08:00', end: '2030-06-10T13:00:00+08:00' };
const levels = { CONTRIBUTOR: 'contributor', EDITOR: 'editor', OVERRIDE: 'override', OWNER: 'owner', ROOT: 'root' };
function calendar(id, accessLevel, other = {}) { return { id, title: '工作', accessLevel, ...other }; }
function fixture(calendars = []) {
  const calls = { read: 0, ask: 0, list: 0, calendars: [], events: [] };
  const permissions = { granted: true, canAskAgain: true };
  const api = {
    CalendarAccessLevel: levels, AlarmMethod: { ALERT: 'alert' }, EntityTypes: { EVENT: 'event' },
    async isAvailableAsync() { return true; },
    async getCalendarPermissionsAsync() { calls.read++; return permissions; },
    async requestCalendarPermissionsAsync() { calls.ask++; return { granted: true, canAskAgain: true }; },
    async getCalendarsAsync(entity) { calls.list++; assert.equal(entity, 'event'); return calendars; },
    async createCalendarAsync(details) { calls.calendars.push(details); return '23'; },
    async getEventAsync(id) { return { id, alarms: [{ relativeOffset: 0, method: 'alert' }] }; },
    async createEventAsync(id, details) { calls.events.push([id, details]); return '601'; },
  };
  return { api, calls, permissions };
}

test('opening and cancelling a review does not prompt or write', async () => {
  const { api, calls, permissions } = fixture();
  permissions.granted = false;
  reviewedCalendarSave(api, action);
  assert.deepEqual(await readCalendarAccess(api), { kind: 'permission', canAskAgain: true });
  assert.deepEqual(calls, { read: 1, ask: 0, list: 0, calendars: [], events: [] });
  await readCalendarAccess(api, true);
  assert.equal(calls.ask, 1);
  assert.equal(calls.list, 1);
  permissions.canAskAgain = false;
  await readCalendarAccess(api, true);
  assert.equal(calls.ask, 1);
});

test('writable Android access levels and primary sort exclude unknown/read and invalid IDs', async () => {
  const { api } = fixture([
    calendar('9', 'none'), calendar('10', 'read'), calendar('11', 'respond'), calendar('12', 'freebusy'),
    calendar('1', 'contributor'), calendar('2', 'editor'), calendar('3', 'override', { allowsModifications: false }),
    calendar('4', 'root'), calendar('5', 'owner', { isPrimary: true }), calendar('0', 'root'), calendar('99', 'x'),
  ]);
  const state = await readCalendarAccess(api);
  assert.deepEqual(state.calendars.map(x => x.id).sort(), ['1', '2', '3', '4', '5']);
  assert.equal(state.calendars[0].id, '5');
});

test('confirmation rechecks access, shares duplicate in-flight confirmations and remembers a successful receipt', async () => {
  const { api, calls } = fixture([calendar('8', 'editor')]);
  const save = reviewedCalendarSave(api, action);
  const a = save({ kind: 'existing', id: '8' });
  const b = save({ kind: 'existing', id: '8' });
  assert.equal(a, b);
  assert.deepEqual(await a, { id: '601', reminder: 'off' });
  assert.deepEqual(await save({ kind: 'existing', id: '8' }), { id: '601', reminder: 'off' });
  assert.deepEqual(calls.events, [['8', { title: action.title, startDate: new Date(action.start), endDate: new Date(action.end) }]]);
  assert.deepEqual(calls.calendars, []);
});

test('a deleted calendar or revoked permission cannot write; a corrected selection can retry', async () => {
  const { api, calls, permissions } = fixture([calendar('8', 'editor'), calendar('9', 'read')]);
  const save = reviewedCalendarSave(api, action);
  await assert.rejects(save({ kind: 'existing', id: '9' }), /不可写/);
  permissions.granted = false;
  await assert.rejects(save({ kind: 'existing', id: '8' }), /权限/);
  assert.equal(calls.ask, 0);
  assert.equal(calls.events.length, 0);
  permissions.granted = true;
  assert.deepEqual(await save({ kind: 'existing', id: '8' }), { id: '601', reminder: 'off' });
});

test('no-account device explicitly creates one real local provider calendar and one event', async () => {
  const { api, calls } = fixture([calendar('2', 'read')]);
  assert.deepEqual((await readCalendarAccess(api)).calendars, []);
  assert.equal(calls.calendars.length, 0);
  const save = reviewedCalendarSave(api, action);
  await save({ kind: 'local' });
  await save({ kind: 'local' });
  assert.equal(calls.calendars.length, 1);
  const local = calls.calendars[0];
  assert.equal(local.name, 'ada_local_events');
  assert.equal(local.source.isLocalAccount, true);
  assert.equal(local.source.type, 'LOCAL');
  assert.equal(local.accessLevel, 'owner');
  assert.equal(local.isVisible, true);
  assert.equal(calls.events.length, 1);
  assert.equal(calls.events[0][0], '23');
});

test('if a local calendar already exists, reuse it; never create or silently switch to another account', async () => {
  const local = calendar('7', 'owner', { name: 'ada_local_events', ownerAccount: 'Ada', source: { name: 'Ada', isLocalAccount: true } });
  const { api, calls } = fixture([local]);
  await reviewedCalendarSave(api, action)({ kind: 'local' });
  assert.deepEqual(calls.calendars, []);
  assert.equal(calls.events[0][0], '7');
  local.source.isLocalAccount = false;
  await assert.rejects(reviewedCalendarSave(api, action)({ kind: 'local' }), /选择/);
  assert.equal(calls.events.length, 1);
  assert.deepEqual(calls.calendars, []);
});

test('uncertain event result can never report success or replay a write in the same review', async () => {
  for (const returned of [undefined, '', '-1', '0', new Error('connection interrupted')]) {
    const { api, calls } = fixture([calendar('8', 'owner')]);
    api.createEventAsync = async () => { calls.events.push(1); if (returned instanceof Error) throw returned; return returned; };
    const save = reviewedCalendarSave(api, action);
    for (let i = 0; i < 2; i++) await assert.rejects(save({ kind: 'existing', id: '8' }),
      err => err instanceof CalendarSaveError);
    assert.equal(calls.events.length, 1);
  }
});

test('unavailable providers and invalid actions do not write, local calendar errors make no event', async () => {
  const { api, calls } = fixture();
  api.isAvailableAsync = async () => false;
  assert.equal((await readCalendarAccess(api, true)).kind, 'unavailable');
  assert.equal(calls.read, 0);
  assert.equal(calls.ask, 0);
  api.isAvailableAsync = async () => true;
  for (const invalid of [{ ...action, type: 'other' }, { ...action, end: action.start }]) {
    await assert.rejects(reviewedCalendarSave(api, invalid)({ kind: 'local' }), /无效/);
  }
  api.createCalendarAsync = async () => '';
  await assert.rejects(reviewedCalendarSave(api, action)({ kind: 'local' }), /编号/);
  assert.equal(calls.events.length, 0);
  assert.equal(localEventTime(action.start), localEventTime('2030-06-10T04:00:00Z'));
});

test('opt-in saves an Android ALERT at zero minutes and verifies that exact reminder on the returned event', async () => {
  const { api, calls } = fixture([calendar('8', 'owner')]);
  const save = reviewedCalendarSave(api, action);
  const result = await save({ kind: 'existing', id: '8' }, true);
  assert.deepEqual(result, { id: '601', reminder: 'verified' });
  assert.deepEqual(calls.events[0][1].alarms, [{ relativeOffset: 0, method: 'alert' }]);
  assert.deepEqual(await save({ kind: 'existing', id: '8' }, true), result);
  assert.equal(calls.events.length, 1);
});

test('the event insert waits for durable chat state, and a failed checkpoint permits a safe retry', async () => {
  const { api, calls } = fixture([calendar('8', 'owner')]);
  const save = reviewedCalendarSave(api, action);
  let attempts = 0;
  const abortSave = async () => { attempts++; throw new Error('storage unavailable'); };
  await assert.rejects(save({ kind: 'existing', id: 'missing' }, false, abortSave), /不可写/);
  assert.equal(attempts, 0);
  const choice = { kind: 'existing', id: '8' };
  await assert.rejects(save(choice, false, abortSave), CalendarHistoryWriteError);
  assert.equal(attempts, 1);
  assert.equal(calls.events.length, 0);
  let releaseCheckpoint;
  let reachedCheckpoint;
  const started = new Promise(resolve => { reachedCheckpoint = resolve; });
  const held = new Promise(resolve => { releaseCheckpoint = resolve; });
  const saving = save(choice, false, async () => { reachedCheckpoint(); await held; });
  await started;
  assert.equal(calls.events.length, 0);
  assert.equal(save(choice, false, abortSave), saving);
  releaseCheckpoint();
  assert.equal((await saving).id, '601');
  assert.equal(calls.events.length, 1);
  assert.equal(attempts, 1);
});

test('missing/unverifiable alert never downgrades a returned event ID or repeats its write', async () => {
  for (const result of [new Error(), { id: '601', alarms: [] }, { id: '602', alarms: [{ relativeOffset: 0, method: 'alert' }] },
    { id: '601', alarms: [{ relativeOffset: -10, method: 'alert' }] }]) {
    const { api, calls } = fixture([calendar('8', 'owner')]);
    api.getEventAsync = async () => { if (result instanceof Error) throw result; return result; };
    const save = reviewedCalendarSave(api, action);
    const stored = await save({ kind: 'existing', id: '8' }, true);
    assert.deepEqual(stored, { id: '601', reminder: 'unconfirmed' });
    assert.deepEqual(await save({ kind: 'existing', id: '8' }, true), stored);
    assert.equal(calls.events.length, 1);
  }
});
