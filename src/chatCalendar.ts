import type * as Calendar from 'expo-calendar';
import { isAgentAction, type AgentAction } from './engine.ts';

export type CalendarAction = Extract<AgentAction, { type: 'calendar' }>;
type CalendarApi = Pick<typeof Calendar,
  'CalendarAccessLevel' | 'AlarmMethod' | 'getEventAsync' | 'EntityTypes' | 'isAvailableAsync' | 'requestCalendarPermissionsAsync' |
  'getCalendarPermissionsAsync' | 'getCalendarsAsync' | 'createCalendarAsync' | 'createEventAsync'
>;
type CalendarRecord = Calendar.Calendar;
export type CalendarAccess =
  | { kind: 'ready'; calendars: CalendarRecord[] }
  | { kind: 'permission'; canAskAgain: boolean }
  | { kind: 'unavailable' };
export type CalendarChoice = { kind: 'existing'; id: string } | { kind: 'local' };
export const localCalendarTitle = 'Ada 本机日历';
const localAccount = 'Ada';
const localCalendarName = 'ada_local_events';

function providerId(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value);
}

function writable(calendars: CalendarRecord[], levels: CalendarApi['CalendarAccessLevel']) {
  const allowed = new Set([levels.CONTRIBUTOR, levels.EDITOR, levels.OVERRIDE, levels.OWNER, levels.ROOT]);
  return calendars.filter(calendar => providerId(calendar.id) && calendar.accessLevel && allowed.has(calendar.accessLevel))
    .sort((a, b) => Number(!!b.isPrimary) - Number(!!a.isPrimary) || a.title.localeCompare(b.title));
}

function ownLocalCalendar(calendar: CalendarRecord) {
  return calendar.name === localCalendarName && calendar.source?.isLocalAccount === true &&
    calendar.source.name === localAccount && calendar.ownerAccount === localAccount;
}

export function calendarLabel(calendar: Pick<CalendarRecord, 'id' | 'title' | 'name'>) {
  return calendar.title || calendar.name || '日历 ' + calendar.id;
}

export async function readCalendarAccess(api: CalendarApi, ask = false): Promise<CalendarAccess> {
  if (!await api.isAvailableAsync()) return { kind: 'unavailable' };
  let permission = await api.getCalendarPermissionsAsync();
  if (!permission.granted && permission.canAskAgain && ask) permission = await api.requestCalendarPermissionsAsync();
  if (!permission.granted) return { kind: 'permission', canAskAgain: permission.canAskAgain };
  return { kind: 'ready', calendars: writable(await api.getCalendarsAsync(api.EntityTypes.EVENT), api.CalendarAccessLevel) };
}

export class CalendarSaveError extends Error {}
export class CalendarHistoryWriteError extends Error {}

type SaveReceipt = { id: string; reminder: 'off' | 'verified' | 'unconfirmed' };

// Keep the in-flight promise and successful provider receipt for the lifetime of this reviewed card.
export function reviewedCalendarSave(api: CalendarApi, action: CalendarAction) {
  let pending: Promise<SaveReceipt> | undefined;
  let receipt: SaveReceipt | undefined;
  let uncertain = false;

  async function write(choice: CalendarChoice, remind: boolean, onWillSave?: () => Promise<void>) {
    if (!isAgentAction(action) || action.type !== 'calendar') throw new Error('日程内容或时间无效，请重新描述。');
    const access = await readCalendarAccess(api);
    if (access.kind !== 'ready') throw new Error('日历权限或服务不可用，请刷新后检查。');

    let calendarId: string;
    if (choice.kind === 'existing') {
      const calendar = access.calendars.find(item => item.id === choice.id);
      if (!calendar) throw new Error('所选日历已不可写，请刷新后重新选择。');
      calendarId = calendar.id;
    } else {
      const calendar = access.calendars.find(ownLocalCalendar);
      if (calendar) {
        calendarId = calendar.id;
      } else {
        if (access.calendars.length) throw new Error('设备已有可写日历，请刷新后选择。');
        let created: string;
        try {
          created = await api.createCalendarAsync({
            name: localCalendarName, title: localCalendarTitle, color: '#0B57D0',
            ownerAccount: localAccount, source: { name: localAccount, type: 'LOCAL', isLocalAccount: true },
            accessLevel: api.CalendarAccessLevel.OWNER, isVisible: true, isSynced: true,
          });
        } catch {
          throw new Error('未能创建本机日历。请刷新日历列表，或手动打开系统日历草稿。');
        }
        if (!providerId(created)) throw new Error('未能确认本机日历的编号，请刷新日历列表。');
        calendarId = created;
      }
    }

    // A restarted chat must know an insert may have happened even if the OS kills Ada
    // before the provider returns the event ID.
    if (onWillSave) {
      try {
        await onWillSave();
      } catch {
        throw new CalendarHistoryWriteError('未能记录这次保存请求，日程尚未写入。请重试或选择手动打开系统日历草稿。');
      }
    }
    let id: string;
    try {
      id = await api.createEventAsync(calendarId, {
        title: action.title, startDate: new Date(action.start), endDate: new Date(action.end),
        ...(remind ? { alarms: [{ relativeOffset: 0, method: api.AlarmMethod.ALERT }] } : {}),
      });
      if (!providerId(id)) throw new Error();
    } catch {
      // A bridge interruption can lose the response after the provider inserted a row.
      uncertain = true;
      throw uncertainSave();
    }
    let reminder: SaveReceipt['reminder'] = remind ? 'unconfirmed' : 'off';
    if (remind) {
      try {
        const event = await api.getEventAsync(id);
        if (event.id === id && event.alarms?.some(alarm => alarm.relativeOffset === 0 && alarm.method === api.AlarmMethod.ALERT)) {
          reminder = 'verified';
        }
      } catch { /* The event ID still confirms the event, even if its reminder cannot be read. */ }
    }
    receipt = { id, reminder };
    return receipt;
  }

  function uncertainSave() {
    return new CalendarSaveError('未收到有效的日程编号。请先在日历中核对。如未保存，可手动建立日程。');
  }

  return (choice: CalendarChoice, remind = false, onWillSave?: () => Promise<void>): Promise<SaveReceipt> => {
    if (receipt) return Promise.resolve(receipt);
    if (uncertain) return Promise.reject(uncertainSave());
    if (!pending) pending = write(choice, remind, onWillSave).finally(() => { pending = undefined; });
    return pending;
  };
}

export function localEventTime(iso: string): string {
  return new Date(iso).toLocaleString('zh-CN', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}
