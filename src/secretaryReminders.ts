import type { ChatAgentModel } from './chatAgent.ts';
import { completeReminderTime, extractReminderTime, resolveReminderTime } from './reminderTime.ts';

export type ReminderRecord = {
  id: string; title: string; dueAt: number; sourceChatId: string;
  status: 'scheduled' | 'delivered' | 'missed'; exact: boolean;
};
export type ReminderBridge = {
  list(): Promise<ReminderRecord[]>;
  save(id: string, title: string, dueAt: number, sourceChatId: string): Promise<ReminderRecord>;
  reschedule(id: string, expectedDueAt: number, dueAt: number): Promise<ReminderRecord>;
  remove(id: string): Promise<boolean>;
  requestPermission(): Promise<boolean>;
};

type Edit = { op: 'create' | 'move' | 'cancel'; title: string; when: string };
export type ReminderContext =
  | { kind: 'focus'; ids: string[] }
  | { kind: 'pending'; command: Edit; field: 'title' | 'time' | 'choice'; ids: string[]; requestId: string };
type Reply = { text: string; reminder?: ReminderContext; awaitingInput?: true };
type Options = {
  text: string; chatId: string; requestId: string; now?: Date; signal: AbortSignal;
  previous?: ReminderContext; model?: ChatAgentModel; bridge: ReminderBridge | null;
};
type Command = Edit | { op: 'list' };
const idsLimit = 50;
const safeId = (s: unknown): s is string => typeof s === 'string' && /^[a-z\d_-]{1,120}$/i.test(s);
const safeString = (s: unknown, limit: number): s is string => typeof s === 'string' && s.length <= limit && !/[\u0000-\u001f\u007f]/.test(s);

export function restoreReminderContext(raw: unknown): ReminderContext | undefined {
  if (!raw || typeof raw !== 'object') return;
  const data = raw as Partial<ReminderContext>;
  if (!Array.isArray(data.ids) || data.ids.length > idsLimit || !data.ids.every(safeId)) return;
  if (data.kind === 'focus') return {kind:'focus', ids: data.ids};
  if (data.kind !== 'pending' || !safeId(data.requestId) || !data.command || !['title','time','choice'].includes(data.field ?? '')) return;
  const {op, title, when} = data.command;
  if (!['create','move','cancel'].includes(op) || !safeString(title,100) || !safeString(when,100)) return;
  return {kind:'pending', field:data.field!, ids:data.ids, requestId:data.requestId, command:{op,title,when}};
}

const clean = (s: string) => s.trim().replace(/^[\s，,：:、]+|[\s，,。！？?!；;]+$/g,'');
const polished = (s: string) => clean(s).replace(/^(?:(?:麻烦(?:你)?|请你?|帮我|替我|给我)\s*)+/, '');
const label = (s: string) => clean(s).replace(/^(?:叫作|叫做|叫|关于)\s*/, '').replace(/^(?:「([^」]+)」|“([^”]+)”|『([^』]+)』|"([^"]+)")$/, (_,a,b,c,d) => a ?? b ?? c ?? d);
const subject = (s: string) => label(clean(s).replace(/(?:的)?(?:那个|那条|这个|这条)?提醒(?:事项)?$/, '').replace(/^(?:把|将|那个|那条|这个|这条|之前的|刚才的|我的|有关)\s*/, ''));
const pronoun = /^(?:它|这个|那个|这条|那条|这一条|那一条|这件事|那件事|刚才的|上一个|上面那条|一下|个|一条|一个|提醒)?$/;
const reminderCue = /提醒|提个醒|提个醒儿|提(?:我|我个)醒|通知我|叫我一声|别让我忘(?:了|记)|(?:记得|别忘了)(?:叫|喊)我/;
const recurrence = /每天|每(?:一)?(?:周|星期|月|年|晚|早|天)|工作日|每隔|重复提醒|循环提醒|每逢/;
const mixed = /(?:然后|顺(?:便|带)|同时|另外|并且|以及|还要|再帮|[；;]|再(?:提醒|搜索|查找|打开|发送|记到|安排)|[，,]\s*(?:再|还|请帮我|帮我(?:搜|发|找|买|订)))/;
const external = /^(?:在|用|让|请)(?:.{1,20}?)(?:应用|软件|App)(?:里|内|中|上)?|^(?:打开|搜索|检索|上网查|翻译|写一|润色|给.{1,10}发|发(?:给|消息|邮件)|解释|怎么|怎样|为什么|如何|如果|假如|比如|例如|假设)|添加到日历|加入日历|在日历(?:里|中)?(?:添加|安排|创建)/i;
const negated = /不要(?:再)?提醒|别(?:再)?提醒|不用(?:再)?提醒|无需提醒/;
const listForm = /^(?:(?:查[看查下]?|列出|看看|查看|显示|列一下|列列|告诉我|看下|看一下|查一下)\s*)?(?:(?:我(?:还有|有|的)?|目前|现在|接下来|还|已设(?:置)?的|所有|全部|待办的|待处理的|待办|未到期的|待跟进的|待跟进|还有|有|哪些|什么|的)\s*)*(?:提醒(?:事项)?|待跟进事项)(?:(?:都)?有(?:哪些|什么)|列表|有哪些|是什么|呢|吗|了|事项)*$/;
const historyForm = /^(?:(?:查询|查看|列出|看看|我|已经|之前|有哪些|所有|过的?|的)\s*)*(?:提醒过的(?:事|提醒)|已(?:提醒|送达|错过)的(?:提醒|事项)|历史提醒)(?:有哪些|记录|吗)?$/;
const datedList = /^(?:(?:查看|列出|看看|我|在)\s*)*(今天|明天|后天)(?:(?:我|还有|有|哪些|什么|的|要处理的|待办的?)\s*)*提醒(?:有哪些|有什么|吗)?$/;
const moveVerb = /(?:改(?:一)?(?:下)?(?:到|成|为)|改期(?:到|为)?|移(?:到|至)|挪(?:到|至)|调(?:到|整为|整到)|推迟(?:到)?|往后推(?:迟)?|往[前后]挪|推后|延(?:后|迟)(?:到)?|提前(?:到)?)/;
const cancelVerb = /^(?:取消|撤销|删除|去掉|移除)(?:一下|掉)?/;
const intentCreate = /提醒(?:一下)?我(?:一下)?|提个醒(?:儿)?|提(?:我|我个)醒|通知我(?:一下)?|叫我一声|别让我忘(?:了|记)|(?:记得|别忘了)(?:叫|喊)我|(?:设(?:置)?|创建|新建|添加|记)(?:一(?:个|条|项))?提醒(?:事项)?/;
const unsupported = (text: string): Reply => ({text});

function readCommand(text: string): Command | undefined {
  if (historyForm.test(text) || listForm.test(text) || datedList.test(text)) return {op:'list'};
  const move = text.match(moveVerb);
  if (move && move.index !== undefined) {
    const n = move.index;
    const tail = clean(text.slice(n + move[0].length).replace(/(?:再)?提醒(?:我)?(?:一下)?$/,''));
    const relative = /推迟|推后|往后推|往[前后]挪|延后|延迟|提前/.test(move[0]) && !move[0].endsWith('到');
    return {op:'move', title:subject(text.slice(0,n)), when:relative ? move[0] + tail : tail};
  }
  if (cancelVerb.test(text) || negated.test(text)) {
    return {op:'cancel',title:subject(text.replace(cancelVerb,'').replace(negated,'').replace(/^我/,'')),when:''};
  }
  if (!intentCreate.test(text)) return;
  const time = extractReminderTime(text);
  const cue = time.rest.match(intentCreate);
  if (!cue || cue.index === undefined) return;
  const left = clean(time.rest.slice(0,cue.index)).replace(/(?:到时(?:候)?|记得|别忘了|记着|给我|帮我|请你?|过来|要|届时|的时候|在)$/, '');
  const right = clean(time.rest.slice(cue.index+cue[0].length));
  const title = label(left && right ? left + right : right || left);
  return {op:'create',title,when:time.when};
}

// A model may extract two literal spans only. It cannot supply device IDs, times in milliseconds,
// the operation to perform, or wording that the user did not actually say.
async function extractWithModel(text: string, model: ChatAgentModel, signal: AbortSignal): Promise<Edit | undefined> {
  if (!reminderCue.test(text) || !/(?:提醒|提.{0,2}醒|通知我|别让我忘)/.test(text)) return;
  const system = '用户正在交代一次手机提醒。提取原话中完整的待提醒事项 title 和日期时间 when，各为原话的连续子串。保留日期、上午下午和分钟。只返回 JSON {"title":"…","when":"…"}。缺少的字段填空字符串。如果只是闲聊、询问用法或同时交代多件事，返回 null。';
  let raw: unknown;
  try { raw = JSON.parse((await model([{role:'user',content:text}],system,signal)).trim()); }
  catch { return; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).sort().join(',') !== 'title,when') return;
  const {title,when} = raw as Record<string,unknown>;
  if (!safeString(title,100) || !safeString(when,100) || !title.trim() || !text.includes(title) || !text.includes(when)) return;
  const time = extractReminderTime(text);
  if (time.ambiguous || (time.when && time.when !== when) || (when && title.includes(when))) return;
  return {op:'create',title:title.trim(),when:when.trim()};
}

function rank(input: string) {
  const m = input.match(/^(?:选|要|是|用)?第?\s*([1-9]\d?|[一二两三四五六七八九十])\s*(?:个|条|项)?(?:吧)?$/);
  return m ? (/^\d+$/.test(m[1]) ? Number(m[1]) : m[1]==='两' ? 2 : '一二三四五六七八九十'.indexOf(m[1])+1) : undefined;
}
function displayDate(ms: number) {
  const date = new Date(ms);
  const pad = (n:number) => String(n).padStart(2,'0');
  return `${date.getFullYear()}年${date.getMonth()+1}月${date.getDate()}日 ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
const normalize = (s:string) => s.normalize('NFKC').toLowerCase().replace(/\s/g,'');
function matches(rows: ReminderRecord[], query: string) {
  const needle = normalize(query);
  const exact = rows.filter(row=>normalize(row.title) === needle);
  return exact.length ? exact : rows.filter(row=>normalize(row.title).includes(needle));
}
const numbered = (rows: ReminderRecord[]) => rows.map((row,i)=>`${i+1}. ${displayDate(row.dueAt)}　${row.title}`).join('\n');
const newId = (requestId: string) => 'rem-' + requestId;

function pending(command: Edit, field: 'choice'|'title'|'time', ids: string[], requestId: string, text: string): Reply {
  return {text, awaitingInput:true, reminder:{kind:'pending',command,field,ids,requestId}};
}
function continuePending(text: string, context: Extract<ReminderContext,{kind:'pending'}>) {
  const {command,field} = context;
  if (field === 'choice') return;
  const time = extractReminderTime(text);
  if (field === 'time' && !time.ambiguous && time.when && !clean(time.rest).replace(/^(?:是|改到|在|就|定在|放在)|吧$/g,'')) {
    return {...command,when:completeReminderTime(command.when,time.when)};
  }
  if (field === 'title' && !time.when && text.length<=100 && !/[?？]|什么|为什么|怎么/.test(text) && !external.test(text))
    return {...command,title:label(text)};
}

// Retrying a committed turn must not apply “推迟半小时” to its own result a second time.
// Storage compare-and-set protects the same reminder when different turns race each other.
const recentRequests = new WeakMap<ReminderBridge, Map<string,Promise<Reply | null>>>();
export async function handleReminderChat(options: Options): Promise<Reply | null> {
  if (!options.bridge || options.signal.aborted) return runReminderChat(options);
  const key = options.chatId + '/' + options.requestId;
  const entries = recentRequests.get(options.bridge) ?? new Map<string,Promise<Reply|null>>();
  recentRequests.set(options.bridge,entries);
  const previous = entries.get(key);
  if (previous) return previous;
  const work = runReminderChat(options);
  entries.set(key,work);
  let receipt: Reply | null = null;
  try { return receipt = await work; }
  finally {
    if (receipt?.reminder?.kind !== 'focus') entries.delete(key);
    if (entries.size>128) entries.delete(entries.keys().next().value!);
  }
}

async function runReminderChat(options: Options): Promise<Reply | null> {
  const {bridge,signal,previous,model} = options;
  const now = options.now ?? new Date();
  const text = polished(options.text.trim());
  if (!text || text.length>360 || external.test(text) || signal.aborted || !safeId(options.requestId)) return null;
  // Reported requests and examples do not authorize a notification on this phone.
  if (/^[“「『"]|(?:说|写道|写着|举例)[过了]?\s*[：:“「『"]|(?:她|他|朋友|老师|同学|妈妈|爸爸|主管|老板|同事)(?:刚刚|刚才|曾经|曾|已经|总是|经常|会|又)?提醒(?:过|了)?我|不要取消|别取消/.test(text)) return null;
  const cue = reminderCue.test(text);
  if (/(?:举例|句子|翻译|翻成|怎么用|怎么设置|怎么取消|写成|措辞|的意思|这句话|提醒功能|提醒权限|通知权限)|(?:提醒我|通知我).*(?:什么意思|怎么说)/.test(text)) return null;
  if (/(?:如果|假如|一旦|要是|等(?:我|你|他)到了|到了再)|(?:每当|下雨(?:时|就)|价格低于)/.test(text) && cue)
    return unsupported('这项提醒需要触发条件。现在可以给我一个具体时间，我会按时间通知你。');
  if (cue && (recurrence.test(text) || mixed.test(text) || (text.match(/提醒(?:我|一下我)/g)?.length ?? 0)>1))
    return unsupported(recurrence.test(text) ? '目前支持单次提醒。你想先安排哪一天、几点？' : '这里有多件事。先告诉我其中一项和它的提醒时间，我会逐项安排。');
  let command = readCommand(text);
  if (command?.op==='move' && !cue && !extractReminderTime(command.when).when) return null;
  if (command && command.op!=='list' && (mixed.test(text) || extractReminderTime(text).ambiguous))
    return unsupported('我没把这句话对应到一个明确的提醒时间。请把每项提醒和它的时间分开告诉我。');
  let requestId = options.requestId;
  let inheritedIds: string[] | undefined;
  if (!command && previous?.kind === 'pending') {
    if (previous.field === 'choice') {
      const choice = rank(text);
      if (choice && choice > previous.ids.length) return {reminder:previous,awaitingInput:true,text:`可以回复 1 到 ${previous.ids.length} 之间的序号。`};
      if (!choice && (text.length>100 || /[？?]|什么|怎么|帮我|提醒我/.test(text))) return null;
      command = {...previous.command, title:choice ? '' : subject(text)};
      inheritedIds = choice ? [previous.ids[choice-1]] : previous.ids;
    } else {
      command = continuePending(text,previous);
      inheritedIds = previous.ids;
    }
    if (command) requestId = previous.requestId;
  }
  // Model extraction is opt-in through an imperative in this very message. Neither earlier
  // turns nor a model's guess can turn a discussion of reminders into a device action.
  const requestWording = clean(extractReminderTime(options.text).rest);
  const asksForReminder = /^(?:(?:请你?|麻烦(?:你)?|帮我|替我|到时(?:候)?|记得|能不能|能否|可不可以|可以)\s*)*(?:给我|帮我|为我)(?:留|设|来|发|安排)?(?:[一那个条次项]+)?(?:提醒|提个醒)/.test(requestWording);
  if (!command && cue && model && asksForReminder && !negated.test(text) && !mixed.test(text))
    command = await extractWithModel(text,model,signal);
  if (!command) return null;
  if (!bridge) return {text:'手机提醒需要在安卓版 Ada 中使用。'};
  if (signal.aborted) return null;
  const explicit = cue || !!previous;
  try {
    const rows = await bridge.list();
    if (signal.aborted) return null;
    const scheduled = rows.filter(row => row.status==='scheduled').sort((a,b)=>a.dueAt-b.dueAt);
    if (command.op === 'list') {
      const history = historyForm.test(text);
      const day = text.match(datedList)?.[1];
      const from = new Date(now); from.setHours(0,0,0,0);
      from.setDate(from.getDate()+(day==='明天'?1:day==='后天'?2:0));
      const until = new Date(from); until.setDate(until.getDate()+1);
      const list = history ? rows.filter(row=>row.status!=='scheduled').sort((a,b)=>b.dueAt-a.dueAt) :
        day ? scheduled.filter(row=>row.dueAt>=from.getTime() && row.dueAt<until.getTime()) : scheduled;
      if (!list.length) return {text:history ? '还没有已发出或错过的提醒。' : day ? day+'没有待提醒的事。' : '你目前没有待提醒的事。'};
      const visible = list.slice(0,idsLimit);
      const body = history ? visible.map(r=>`${displayDate(r.dueAt)}　${r.title}（${r.status==='delivered'?'已发出':'已错过'}）`).join('\n') : numbered(visible);
      return {text:`${history?'有记录的':day??'待办的'}提醒共 ${list.length} 项${list.length>visible.length ? `，先列出 ${visible.length} 项` : ''}。\n${body}`,
        reminder:{kind:'focus',ids:history ? [] : visible.map(r=>r.id)}};
    }
    const {op,title,when} = command;
    let target: ReminderRecord | undefined;
    if (op !== 'create') {
      const rankId = rank(title);
      let allowedIds = inheritedIds;
      if (!allowedIds && previous?.kind==='focus' && (pronoun.test(title) || rankId)) {
        if (rankId && !previous.ids[rankId-1]) return {text:'这个序号不在刚才列出的提醒中。请告诉我提醒名称。'};
        allowedIds = rankId ? [previous.ids[rankId-1]] : previous.ids;
      }
      const candidates = allowedIds ? scheduled.filter(r=>allowedIds.includes(r.id)) : scheduled;
      const named = !pronoun.test(title) && !rankId;
      const choices = named ? matches(candidates,title) : candidates;
      if (!choices.length) {
        if (!explicit && named) return null;
        return {text:title && !pronoun.test(title) ? `没有找到待办的「${title}」提醒。` : '目前找不到可修改的待办提醒。'};
      }
      if (!explicit && !named && op==='cancel') return null;
      if (choices.length!==1) {
        const visible = choices.slice(0,idsLimit);
        return pending(command,'choice',visible.map(r=>r.id),requestId,`你想${op==='cancel'?'取消':'修改'}哪一条？可以回复序号。\n` + numbered(visible));
      }
      target = choices[0];
    }
    if (op==='cancel' && target) {
      if (signal.aborted) return null;
      const removed = await bridge.remove(target.id);
      if (!removed || (await bridge.list()).some(r=>r.id===target.id)) return {text:`未能确认「${target.title}」已取消。请再查看提醒列表。`};
      return {text:`已取消「${target.title}」的提醒。`,reminder:{kind:'focus',ids:[]}};
    }
    if (!safeString(title,100)) return {text:'提醒标题请控制在 100 个字以内。'};
    if (op==='create' && !title) return pending(command,'title',[],requestId,'要提醒你做什么？');
    if (!when || extractReminderTime(text).ambiguous) {
      return pending(command,'time',target ? [target.id]:[],requestId,`你想在什么时候收到「${target?.title ?? title}」的提醒？`);
    }
    const time = resolveReminderTime(when,now,target ? new Date(target.dueAt) : undefined);
    if ('error' in time) return pending(command,'time',target ? [target.id]:[],requestId,time.error);
    const id = target?.id ?? newId(requestId);
    const existing = rows.find(r=>r.id===id);
    const name = target?.title ?? title;
    const receipt = (row: ReminderRecord): Reply => ({
      text:`${op==='move' ? '已把「'+name+'」的提醒改到 ' : '已安排「'+name+'」，提醒时间是 '}${displayDate(row.dueAt)}。${row.exact ? '' : '系统可能会延后送达通知。'}`,
      reminder:{kind:'focus',ids:[row.id]},
    });
    if (existing?.status==='scheduled' && existing.title===name && existing.dueAt===time.dueAt) return receipt(existing);
    if (!target && existing) return {text:`这条请求已处理过。可以查看提醒列表核对「${existing.title}」的状态。`};
    if (signal.aborted) return null;
    if (!await bridge.requestPermission()) return {text:'需要允许 Ada 发送通知才能到点提醒你。开启通知后可以再发一次这条要求。'};
    if (signal.aborted) return null;
    const sourceChatId = target?.sourceChatId ?? options.chatId;
    if (target) await bridge.reschedule(id,target.dueAt,time.dueAt);
    else await bridge.save(id,name,time.dueAt,sourceChatId);
    const stored = (await bridge.list()).find(r=>r.id===id);
    if (!stored || stored.status!=='scheduled' || stored.dueAt!==time.dueAt || stored.title!==name || stored.sourceChatId!==sourceChatId)
      return {text:'还没能从手机确认这条提醒的状态，请查看提醒列表。'};
    return receipt(stored);
  } catch {
    return {text:'暂时无法核对手机里的提醒，请稍后查看提醒列表。'};
  }
}
