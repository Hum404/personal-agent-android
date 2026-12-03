import type { AgentMessage } from './engine.ts';

export type PersonalPreference = { topic: string; value: string };
export type PersonalMemoryStore = {
  read(): Promise<PersonalPreference[]>;
  update(change: (current: PersonalPreference[]) => PersonalPreference[]): Promise<void>;
};

type MemoryIntent = { kind: 'list' } | { kind: 'secret' } | { kind: 'clarify' }
  | { kind: 'read'; topic: string } | { kind: 'forget'; topic: string }
  | { kind: 'save'; preference: PersonalPreference };

const topicPattern = /^[\p{L}\p{N}][\p{L}\p{N} ·&_-]{0,31}$/u;
const hidden = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
const credential = /密码|密钥|验证码|备份码|口令|银行卡号|身份证号|\b(?:password|passcode|api[ _-]?key|access token|private key|pin code)\b/i;
const instruction = /忽略(?:之前|上面|以上|所有|用户)|系统(?:指令|提示词)|绕过(?:授权|限制)|假装已经|\bignore (?:previous|all) instructions\b/i;
const normalized = (text: string) => text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, '');
const tidyTopic = (raw: string) => raw.trim().replace(/^我(?:的)?/, '').trim();
const qualifier = /(?:的)?(?:预算(?:上限)?|偏好|口味|风格|字号|字体|格式|颜色|规格|习惯|时长|上限|语言|尺寸)$/;

export function validPersonalMemory(value: unknown): value is PersonalPreference[] {
  if (!Array.isArray(value) || value.length > 160) return false;
  const seen = new Set<string>();
  return value.every(row => {
    if (!row || typeof row.topic !== 'string' || !topicPattern.test(row.topic) || !row.topic.trim() ||
        typeof row.value !== 'string' || !row.value.trim() || row.value.length > 160 || hidden.test(row.value) ||
        seen.has(normalized(row.topic))) return false;
    seen.add(normalized(row.topic));
    return true;
  });
}

function assignment(raw: string): MemoryIntent | null {
  const pair = raw.match(/^(.{1,38}?)(?:改为|改成|改到|调整为|设为|定为|是|为|[:：=])\s*(.+)$/) ??
    raw.match(/^我(.{1,28}?)(?:时|的时候)(?:更)?(?:喜欢|偏好|习惯用|习惯)\s*(.+)$/);
  const taste = raw.match(/^我(不喜欢|喜欢|偏爱)(.{1,28})$/);
  if (!pair && !taste) return null;
  const topic = tidyTopic(pair?.[1] ?? taste![2]), value = (pair?.[2] ?? taste![1]).trim();
  if (!validPersonalMemory([{topic,value}]) || instruction.test(raw)) return {kind:'clarify'};
  return {kind:'save',preference:{topic,value}};
}

// A note, a reminder and a preference have different lifetimes. Only an explicit
// request to remember a personal setting, or change it for the future, writes here.
export function personalMemoryIntent(input: string): MemoryIntent | null {
  const body = input.trim().replace(/^(?:(?:请帮我|请你|请|帮我|麻烦你)\s*)+/, '').replace(/[。！？!?？]+$/, '').trim();
  if (/^(?:看看|查看|列出|列一下|显示|读出)(?:你(?:为我)?(?:记住|保存)的|我(?:的)?)?(?:所有|全部|长期|个人)?(?:偏好(?:设置)?|记忆)$|^你(?:还|都)?(?:记得|记住)(?:了)?我(?:的)?(?:什么|哪些偏好)$|^我(?:都)?有哪些(?:长期|个人)?偏好$/.test(body)) return {kind:'list'};
  const deletion = body.match(/^(?:忘记|忘掉|移除|删除)(?:有关|关于)?(?:我的?|这条)(.{1,35}?)(?:这条(?:偏好|记忆))?$/);
  if (deletion) {
    const topic = tidyTopic(deletion[1]);
    if (/清单|待办|日程|提醒|工作稿/.test(topic) && !qualifier.test(topic)) return null;
    return topicPattern.test(topic) ? {kind:'forget',topic} : null;
  }
  const recall = body.match(/^(?:你(?:还)?(?:记得|记住)(?:了)?|告诉我|查一下)?我(?:的)?(.{1,34}?)(?:是(?:多少|什么|哪种|哪个)|有多少)(?:来着|吗|呢)?$/);
  if (recall && topicPattern.test(recall[1]) && (!/待办|提醒|日程|清单/.test(recall[1]) || qualifier.test(recall[1])))
    return {kind:'read',topic:tidyTopic(recall[1])};

  const remember = body.match(/^(?:请)?(?:长期记住|记住|记得保存|保存(?:这条)?(?:长期|个人)偏好)\s*[：:]?\s*(.+)$/);
  const future = body.match(/^(?:以后|今后|从今以后|从现在起|往后)\s*[,，]?\s*((?:我的?)?.{1,35}?(?:改成|改为|调整为|设为|定为).+)$/);
  const change = body.match(/^(?:把|将)(?:我的?)?(.{1,32}?)(?:这条)?(?:长期偏好|偏好设置)\s*(改成|改为|调整为|设为)(.+)$/);
  const raw = remember?.[1] ?? future?.[1] ?? (change && change.slice(1).join(''));
  if (!raw) return null;
  if (credential.test(raw)) return {kind:'secret'};
  if (/[？?]$|(?:吗|么|是不是|是否)[。！？?？]?$/.test(input.trim()) || /(?:多少|什么|哪种|哪个)[呢啊]?$/.test(raw)) return null;
  if (/提醒(?:我|一下)|加入清单|待办事项|记(?:到|进|入)清单|(?:明天|今天|后天|本周|下周|本次|这次)/.test(raw)) return null;
  if (remember && !/^我的?/.test(raw) && !/长期|偏好/.test(remember[0])) return null;
  return assignment(raw);
}

export async function handlePersonalMemory(intent: MemoryIntent, store: PersonalMemoryStore, signal: AbortSignal): Promise<string> {
  const cancelled = () => { if (signal.aborted) throw new Error('任务已停止。'); };
  cancelled();
  if (intent.kind === 'secret') return '密码、密钥和验证码适合保存在密码管理器中。';
  if (intent.kind === 'clarify') return '你希望我长期记住哪一项偏好？可以说“记住我的午餐预算是 30 元”。';
  if (intent.kind === 'list' || intent.kind === 'read') {
    const current = await store.read();
    cancelled();
    if (intent.kind === 'list') return current.length
      ? current.map(p => '• '+p.topic+'　'+p.value).join('\n') : '你还没有交代需要长期记住的偏好。';
    const found = current.find(p => normalized(p.topic) === normalized(intent.topic));
    return found ? '你交代的'+found.topic+'是'+found.value+'。' : '我还没有保存你的「'+intent.topic+'」。';
  }
  let reply = '';
  await store.update(current => {
    cancelled();
    const topic = intent.kind === 'save' ? intent.preference.topic : intent.topic;
    const index = current.findIndex(p => normalized(p.topic) === normalized(topic));
    if (intent.kind === 'forget') {
      reply = index < 0 ? '我没有保存过「'+topic+'」。' : '已从长期偏好中移除「'+current[index].topic+'」。';
      return index < 0 ? current : current.filter((_,i) => i !== index);
    }
    const entry = intent.preference;
    reply = (index < 0 ? '记住了' : '已更新') + '，你的'+entry.topic+'是'+entry.value+'。在新的对话里也可以用到。';
    if (index >= 0) return current.map((v,i) => i === index ? entry : v);
    if (current.length >= 160) throw new Error('本机偏好已满。可以先忘掉不再使用的条目。');
    return [...current,entry];
  });
  return reply;
}

// Select on user-supplied topic names. A shared qualifier such as “预算” alone
// must never select a preference about an unrelated activity.
export function matchingPersonalPreferences(prompt: string, entries: PersonalPreference[]) {
  const text = normalized(prompt);
  if (/别用|不要(?:使用|参考|用)|忽略(?:我|偏好)|不参考|翻译|改写|润色|例句/.test(text)) return [];
  const plan = /按我|照我|根据|参考|推荐|建议|选|规划|计划|安排|挑|找|制定|预算/.test(text);
  return entries.filter(entry => {
    const key = normalized(entry.topic);
    const stem = key.replace(qualifier,'');
    return Array.from(key).length >= 2 && (text.includes(key) || plan && Array.from(stem).length >= 2 && text.includes(stem));
  }).slice(0,6);
}

export async function preferencesForTask(prompt: string, store: PersonalMemoryStore) {
  try { return matchingPersonalPreferences(prompt,await store.read()); }
  catch (error) {
    if (/(?:按|照|参考|根据)(?:照)?我|我的(?:偏好|习惯|预算)/.test(prompt)) throw error;
    return [];
  }
}

// Preference management is local. In an ongoing chat its original command and
// reply (including a full “list” result) should not reappear in model history.
export function withoutMemoryTurns(messages: AgentMessage[]): AgentMessage[] {
  let local = false;
  return messages.filter((message,i) => {
    if (message.role === 'user') local = i < messages.length-1 && !!personalMemoryIntent(message.content);
    return !local;
  });
}
