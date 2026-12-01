type ClockQuery = { place: string; dateOnly: boolean; english: boolean; explicitLocation: boolean };

const cities: Record<string, string> = {
  '北京': 'Asia/Shanghai', beijing: 'Asia/Shanghai', '上海': 'Asia/Shanghai', shanghai: 'Asia/Shanghai',
  '广州': 'Asia/Shanghai', guangzhou: 'Asia/Shanghai', '深圳': 'Asia/Shanghai', shenzhen: 'Asia/Shanghai',
  '香港': 'Asia/Hong_Kong', 'hong kong': 'Asia/Hong_Kong', '台北': 'Asia/Taipei', taipei: 'Asia/Taipei',
  '东京': 'Asia/Tokyo', '東京': 'Asia/Tokyo', '日本东京': 'Asia/Tokyo', tokyo: 'Asia/Tokyo',
  '首尔': 'Asia/Seoul', seoul: 'Asia/Seoul', '新加坡': 'Asia/Singapore', singapore: 'Asia/Singapore',
  '伦敦': 'Europe/London', london: 'Europe/London', '巴黎': 'Europe/Paris', paris: 'Europe/Paris',
  '柏林': 'Europe/Berlin', berlin: 'Europe/Berlin', '悉尼': 'Australia/Sydney', sydney: 'Australia/Sydney',
  '纽约': 'America/New_York', '紐約': 'America/New_York', 'new york': 'America/New_York', nyc: 'America/New_York',
  '洛杉矶': 'America/Los_Angeles', 'los angeles': 'America/Los_Angeles',
  '旧金山': 'America/Los_Angeles', 'san francisco': 'America/Los_Angeles',
  '芝加哥': 'America/Chicago', chicago: 'America/Chicago', utc: 'UTC', gmt: 'UTC', '协调世界时': 'UTC',
};

// The whole utterance must be a current clock/date question. Commands, offsets and comparisons have other meanings.
const otherIntent = /打开|启动|切换|设置|提醒|闹钟|日程|日历|预约|预订|会议|计划|工作时间|营业|开门|关门|上班|下班|上课|下课|出发|到达|起飞|落地|火车|航班|电影|搜索|导航|地图|时差|相差|换算|还有多久|过去|之前|之后|以前|以后|小时|分钟后|上周|下周|明天|昨天|如果|分别|相比|以及|和|与|\b(?:remind|alarm|schedule|meeting|opens?|closes?|start|flight|train|tomorrow|yesterday|compare|difference|versus|and|from|until|ago|hours?|minutes?|seconds?)\b/i;
const iana = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z][A-Za-z0-9_+-]*){1,2}$/;

function parseQuery(input: string): ClockQuery | null {
  if (input.length > 140 || /[\u0000-\u001f\u007f]/.test(input)) return null;
  const query = input.trim().replace(/[?？!！。]+$/, '').trim()
    .replace(/^(?:(?:请问|能否告诉我|能告诉我|我想知道|告诉我|你知道|麻烦你|帮我|请|查询一下|查询|查一下|查下|看一下|看看|看下)\s*)+/, '')
    .replace(/[吗呢呀啊]$/, '').replace(/,?\s+please$/i, '').trim();
  if (!query || otherIntent.test(query)) return null;

  const english = query.match(/^(?:(?:what(?:'s| is) (?:the )?(?:current |local )?time|what time is it|(?:the )?(?:current |local )?time)|(what(?:'s| is) (?:today's|the current|the) date|(?:today's|current) date|what (?:day|date) is it))(?: (?:right )?now| today)?(?: (?:in|at) (.+?))?(?: (?:right )?now| today)?$/i);
  if (english) return { place: english[2]?.trim() ?? '', dateOnly: !!english[1], english: true, explicitLocation: !!english[2] };

  const text = query.replace(/^(?:现在|当前|此刻|目前)\s*/, '').replace(/^在(?=.+(?:几点|时间|日期))/, '');
  const match = text.match(/^(.*?)(?:的)?(?:当地|本地|本机)?(?:时间)?(?:今天|今日|现在|当前|此刻|目前)?(?:的)?(?:是)?\s*(?:几点(?:钟|几分)?(?:了)?|几时(?:了)?|什么时间|时间(?:现在|当前)?(?:是多少|是什么)?|(几月几[日号]|[几多]号|星期几|周几|礼拜几|什么日期|日期(?:是多少|是什么)?))$/);
  if (!match) {
    const englishCityFirst = query.match(/^([a-z][a-z_+\-/ ]+?) (?:local )?time(?: (?:right )?now)?$/i);
    return englishCityFirst ? { place: englishCityFirst[1].trim(), dateOnly: false, english: true, explicitLocation: false } : null;
  }
  const place = match[1].trim();
  return { place, dateOnly: !!match[2], english: false, explicitLocation: /现在|当前|此刻|目前|当地时间/.test(query) };
}

/** Uses the supplied instant and the Android/JS timezone database. Omitting a zone selects this device's zone. */
export function inlineClock(input: string, now: Date): string | null {
  const q = parseQuery(input);
  if (!q || !Number.isFinite(now.getTime())) return null;
  const place = q.place;
  if (place && !/^[A-Za-z\u3400-\u9fff][A-Za-z0-9\u3400-\u9fff _+/-]{0,79}$/u.test(place)) return null;
  const key = place.toLowerCase();
  const namedZone = Object.prototype.hasOwnProperty.call(cities, key) ? cities[key] : undefined;
  const zone = namedZone ?? (iana.test(place) ? place : undefined);
  const clarification = q.english
    ? 'Which city or time zone do you mean? For example, ask “What time is it in Asia/Tokyo?”'
    : '你想查哪个城市的时间？可以在问题里写出时区名，例如“Asia/Tokyo 现在几点？”。';
  if (place && !zone) return q.explicitLocation ? clarification : null;
  try {
    const format = new Intl.DateTimeFormat(q.english ? 'en-GB' : 'zh-CN', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const parts = Object.fromEntries(format.formatToParts(now).map(part => [part.type, part.value]));
    const clock = (parts.hour === '24' ? '00' : parts.hour) + ':' + parts.minute;
    if (q.english) {
      const date = parts.year + '-' + parts.month + '-' + parts.day;
      const where = place ? ' in ' + place : ' on this device';
      return q.dateOnly ? 'Today is ' + parts.weekday + ', ' + date + where + '.' : 'It is ' + clock + ' on ' + date + where + '.';
    }
    const date = parts.year + '年' + Number(parts.month) + '月' + Number(parts.day) + '日';
    return q.dateOnly ? (place || '本机') + '今天是 ' + date + '，' + parts.weekday + '。'
      : (place ? place + '现在是 ' : '本机时间是 ') + date + ' ' + clock + '。';
  } catch {
    return place ? clarification : null;
  }
}
