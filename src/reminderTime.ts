import { datePattern, localDate, numberValue } from './engine.ts';

const digits = '[零〇一二两三四五六七八九十\\d]+';
const dayPart = '(?:凌晨|清晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里)';
const day = `(?:${datePattern.source}|大后天|昨日|昨天|前天|[今明后](?:晨|早|晚)|今日|明日|后日)`;
const clock = `(?:${digits}\\s*[:：]\\s*\\d{2}(?::\\d{2})?|${digits}\\s*[点时](?:钟)?(?:半|一刻|三刻|${digits}(?:分(?:钟)?)?)?)`;
const duration = `(?:(?:${digits}\\s*个?)?半(?:个)?小时|${digits}\\s*个?(?:小时|钟头|分钟|分(?!钟)|秒钟?|天|周))`;
const shift = '(?:往后推|往前挪|往后挪|推迟|推后|推延|延后|延迟|提前)';
const sep = '[\\s，,]*';
const absolute = `(?:${day}${sep}(?:${dayPart}\\s*)?${clock}|${day}${sep}${dayPart}|${day}|(?:${dayPart}\\s*)?${clock}|${dayPart})`;
const timeExpression = new RegExp(`${shift}\\s*${duration}|${duration}(?:之|以)?[后前]|${absolute}`, 'g');
const relative = new RegExp(`^(?:(${shift})(${duration})|(${duration})(?:之|以)?([后前]))$`);
const dayOnly = new RegExp(`^(?:${datePattern.source})`);
const parseClock = new RegExp(`^(${dayPart})?(${digits})(?:[:：](\\d{2})(?::(\\d{2}))?|[点时](?:钟)?(?:(半|一刻|三刻)|(${digits})(?:分钟?)?)?)$`);
const repeated = /每(?:天|日|早|晚|周|星期|个月|月|年|隔|个?工作日)|循环|定期|隔天|逢周/;
const otherZone = /\b(?:UTC|GMT)\b|时区|北京时间|东京时间|纽约时间|伦敦时间|当地时间|太平洋时间|美国(?:东部|西部)时间/i;
const unsupported = '请告诉我一次提醒的本地日期和时间，例如“明天下午四点”。';
const needClock = '具体几点提醒你？可以告诉我上午或下午。';

export type ReminderTime = { when: string; rest: string; ambiguous: boolean };
export type ResolvedReminderTime = { dueAt: number } | { error: string };

/** Keep the user's words for both the time and the remaining task; never select one of two times. */
export function extractReminderTime(text: string): ReminderTime {
  const missing = {when:'',rest:text.trim(),ambiguous:false};
  if (!text || text.length > 600) return missing;
  const matches = Array.from(text.matchAll(timeExpression));
  if (matches.length > 1 || repeated.test(text) || otherZone.test(text)) return {...missing,ambiguous:true};
  const match = matches[0];
  if (!match) return missing;
  const start = match.index!;
  const end = start + match[0].length;
  // Avoid extracting e.g. 12:00 out of a malformed 112:001, or dropping a range's second hour.
  if (/(?:\d[.．]|[百千万亿]|[零〇一二两三四五六七八九十\d](?:个?小时|分钟))$/.test(text.slice(0,start)) || /\d/.test(text[end] ?? '') ||
      /[至到~～–-]\s*[零一二两三四五六七八九十\d]+(?:[点时]|[:：])/.test(text.slice(end)))
    return {...missing,ambiguous:true};
  return {when:match[0].trim(),rest:(text.slice(0,start) + text.slice(end)).trim(),ambiguous:false};
}

function count(s: string): number {
  if (/^\d{1,6}$/.test(s)) return Number(s);
  if (/^[零〇一二两三四五六七八九]{1,2}$/.test(s) && s.length > 1)
    return Number(Array.from(s).map(n=>numberValue(n)).join(''));
  if (!/^(?:[零〇一二两三四五六七八九]|[一二两三四五六七八九]?十[一二三四五六七八九]?)$/.test(s)) return NaN;
  return numberValue(s);
}

function checked(timestamp: number, now: Date): ResolvedReminderTime {
  if (!Number.isFinite(timestamp)) return {error:unsupported};
  if (timestamp <= now.getTime()) return {error:'这个时间已经过去了。你想改到哪一天、几点？'};
  return {dueAt:timestamp};
}

function relativeTime(match: RegExpMatchArray, now: Date, prior?: Date): ResolvedReminderTime {
  const [,direction,pushed,offset,side] = match;
  if ((direction && !prior) || (!direction && side === '前')) return {error:'请告诉我未来的提醒时间，例如“半小时后”或“明天下午四点”。'};
  const amount = (pushed || offset).replace(/个/g,'');
  const unit = amount.match(/小时|钟头|分钟?|秒钟?|天|周/)![0];
  const quantity = amount.slice(0,-unit.length);
  const halves = quantity.endsWith('半');
  const whole = halves ? quantity.slice(0,-1) : quantity;
  const magnitude = (whole ? count(whole) : 0) + (halves ? 0.5 : 0);
  if (!(magnitude > 0)) return {error:unsupported};
  const n = magnitude * (/提前|往前/.test(direction || '') ? -1 : 1);
  // Calendar days preserve local wall time across daylight-saving changes. Smaller units are elapsed time.
  const base = new Date(direction ? prior! : now);
  if (unit === '天' || unit === '周') {
    base.setDate(base.getDate() + n * (unit === '周' ? 7 : 1));
    return checked(base.getTime(),now);
  }
  const unitMs = /小时|钟头/.test(unit) ? 3_600_000 : /分/.test(unit) ? 60_000 : 1000;
  return checked(base.getTime() + n * unitMs,now);
}

const writtenDays: Record<string,string> = {
  今日:'今天',明日:'明天',后日:'后天',今晨:'今天早上',明晨:'明天早上',后晨:'后天早上',
  今早:'今天早上',明早:'明天早上',后早:'后天早上',今晚:'今天晚上',明晚:'明天晚上',后晚:'后天晚上',
};

function expandDay(phrase:string) {
  return phrase.replace(/^(?:今日|明日|后日|[今明后][晨早晚])/,alias=>writtenDays[alias]);
}

/** Carry forward only the missing part of a time clarification, e.g. 明天下午 + 四点. */
export function completeReminderTime(pending:string, reply:string): string {
  const original = expandDay(pending.replace(/[，,\s]/g,''));
  const addition = expandDay(reply.trim().replace(/[，,\s]/g,''));
  const datePrefix = new RegExp(`^(?:${datePattern.source}|大后天)`);
  const periodPrefix = new RegExp('^' + dayPart);
  const previousDay = original.match(datePrefix)?.[0] ?? '';
  const newDay = addition.match(datePrefix)?.[0] ?? '';
  const oldClock = original.slice(previousDay.length);
  const newClock = addition.slice(newDay.length);
  if (!original || relative.test(addition) || relative.test(original)) return addition;
  if (newDay && !newClock) return newDay + oldClock;
  if (!newClock || !new RegExp(`^(?:${dayPart}|${dayPart}?\\s*${clock})$`).test(newClock)) return addition;
  const oldPart = oldClock.match(periodPrefix)?.[0] ?? '';
  const newPart = newClock.match(periodPrefix)?.[0] ?? '';
  const newTime = newClock.slice(newPart.length);
  const explicit24h = /[:：]/.test(newTime) || count(newTime.split(/[点时]/)[0]) > 12;
  return (newDay || previousDay) + (newPart || (!explicit24h ? oldPart : '')) + (newTime || oldClock.slice(oldPart.length));
}

function localClock(date:Date, hour:number, minute:number, second:number, now:Date): ResolvedReminderTime {
  date.setHours(hour,minute,second,0);
  if (date.getHours() !== hour || date.getMinutes() !== minute) return {error:'当地时钟在这个时间发生了跳转。请选另一个时间。'};
  // A fall-back transition may contain two distinct instants with the same wall-clock time.
  const nextDay = new Date(date);
  nextDay.setDate(nextDay.getDate()+1);
  const overlap = nextDay.getTimezoneOffset()-date.getTimezoneOffset();
  if (overlap > 0) {
    const later = new Date(+date+overlap*60_000);
    if (later.getDate() === date.getDate() && later.getHours() === hour && later.getMinutes() === minute)
      return {error:'当地时钟当天会两次经过这个时间。请换个钟点，或告诉我从现在起多少分钟后提醒。'};
  }
  return checked(date.getTime(),now);
}

/** Resolve against the device's timezone; a clock-only change keeps the reminder's date and AM/PM. */
export function resolveReminderTime(when: string, now: Date, prior?: Date): ResolvedReminderTime {
  if (!Number.isFinite(now.getTime()) || (prior && !Number.isFinite(prior.getTime()))) return {error:unsupported};
  let phrase = when.trim().replace(/[，,\s]+/g,'');
  if (!phrase) return {error:needClock};
  if (phrase.length > 90 || repeated.test(phrase) || otherZone.test(phrase)) return {error:unsupported};
  const offset = phrase.match(relative);
  if (offset) return relativeTime(offset,now,prior);
  if (/^(?:昨天|前天|昨日)/.test(phrase)) return {error:'这个日期已经过去了。你想改到哪一天、几点？'};
  phrase = expandDay(phrase);
  let date: Date | null = new Date(prior ?? now);
  const dayMatch = phrase.match(dayOnly);
  if (dayMatch) {
    date = localDate(dayMatch,now);
    phrase = phrase.slice(dayMatch[0].length);
  } else if (phrase.startsWith('大后天')) {
    date = new Date(now);
    date.setDate(date.getDate()+3);
    phrase = phrase.slice(3);
  }
  if (!date) return {error:'这个日期不存在。请再告诉我日期和时间。'};
  if (!phrase && prior && (dayMatch || when.trim() === '大后天'))
    return localClock(date,prior.getHours(),prior.getMinutes(),prior.getSeconds(),now);
  if (!phrase || new RegExp(`^${dayPart}$`).test(phrase)) return {error:needClock};
  const clockMatch = phrase.match(parseClock);
  if (!clockMatch) return {error:unsupported};
  const [,period,hourText,digitalMinute,digitalSecond,quarter,minuteText] = clockMatch;
  let hour = count(hourText);
  const minute = quarter ? ({半:30,一刻:15,三刻:45} as Record<string,number>)[quarter] : count(digitalMinute ?? minuteText ?? '0');
  const second = Number(digitalSecond ?? 0);
  if (![hour,minute,second].every(Number.isInteger) || hour > (period ? 12 : 23) || minute > 59 || second > 59)
    return {error:'没有读懂这个钟点。可以用 24 小时制告诉我，例如“16:30”。'};
  if (period) {
    if (hour === 12 && /晚上|夜里/.test(period)) {
      date.setDate(date.getDate()+1);
      hour = 0;
    } else if (hour < 12 && (/下午|傍晚|晚上|夜里/.test(period) || (period === '中午' && hour < 11))) hour += 12;
    else if (hour === 12 && /清晨|凌晨|早上|早晨|上午/.test(period)) hour = 0;
  } else if (hour > 0 && hour < 12 && !digitalMinute) {
    if (!prior) return {error:`你说的${hour}点是上午还是下午？`};
    if (prior.getHours() >= 12) hour += 12;
  }
  return localClock(date,hour,minute,second,now);
}
