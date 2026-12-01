import type { GoalResult, PhoneGoalOptions } from './phoneGoal.ts';

export type BrowseMode = 'videoSearch' | 'menuCompare';
export type BrowseGoal = { mode: BrowseMode; target: string; checkOnly: false };
type VideoCheckpoint = { mode: 'videoSearch'; packageName: string; query: string; title: string };
type Offer = { name: string; priceFen: number };
type MenuCheckpoint = { mode: 'menuCompare'; packageName: string; offers: Offer[]; limited: boolean; truncated: boolean };
export type BrowseCheckpoint = VideoCheckpoint | MenuCheckpoint;
const roles = ['searchEntry','queryField','submitSearch','searchQuery','videoResult','videoDetail',
  'menuEntry','comboCategory','offer','menuList','menuEnd','menuStart','menuLimit','browseHint','browseLoading'] as const;
export type BrowseRole = (typeof roles)[number];
export type BrowseItem = {
  id: string; role: BrowseRole; label: string; clickable: boolean; selected: boolean; scrollable: boolean;
  priceFen?: number;
};

const hidden = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
const maxSavedOffers = 80;
function validLabel(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 160 && !!value.trim() && !hidden.test(value);
}
function validPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 10_000_000;
}

/** Restored observations carry no executable controls, session IDs or authorizations. */
export function restoreBrowseCheckpoint(value: unknown, packageName: string): BrowseCheckpoint | undefined {
  if (!value || typeof value !== 'object' || !('mode' in value) || !('packageName' in value) ||
    !packageName || value.packageName !== packageName) return;
  if (value.mode === 'videoSearch' && 'query' in value && 'title' in value &&
    validLabel(value.query) && value.query.length <= 60 && validLabel(value.title)) {
    return {mode:'videoSearch',packageName,query:value.query,title:value.title};
  }
  if (value.mode !== 'menuCompare' || !('offers' in value) || !Array.isArray(value.offers) ||
    value.offers.length > maxSavedOffers || !('limited' in value) ||
    typeof value.limited !== 'boolean' || !('truncated' in value) || typeof value.truncated !== 'boolean') return;
  const offers: Offer[] = [];
  for (const offer of value.offers) {
    if (!offer || !validLabel(offer.name) || !validPrice(offer.priceFen)) return;
    offers.push({name:offer.name,priceFen:offer.priceFen});
  }
  return {mode:'menuCompare',packageName,offers,limited:value.limited,truncated:value.truncated};
}
const unsafeRequest = /(?:付款|支付|结算|下单|购买|加入购物车|加购|优惠券领取|登录|注册|账号|密码|验证码|关注|点赞|发弹幕|发评论|分享给|下载|删除|赌博|下注|色情|成人视频|裸聊|血腥虐杀|制造炸弹|枪支交易)|(?:^|\s)(?:pay|purchase|checkout|buy|betting|porn|nudes|weapon|password)(?:\s|$)/i;
const videoApps = ['哔哩哔哩','哔哩哔哩HD','哔哩哔哩国际版','B站','嗶哩嗶哩','bilibili','bilibili HD'];
const foodApps = ['肯德基','肯德基宅急送','KFC','KFC China','KFC中国'];
function normalized(s: string) { return s.trim().normalize('NFKC').toLowerCase(); }
function scopeNames(label: string, pkg?: string) {
  if (videoApps.some(s => normalized(s) === normalized(label)) ||
    ['tv.danmaku.bili','tv.danmaku.bilibilihd','com.bilibili.app.in','com.bilibili.app.blue'].includes(pkg ?? '')) return [label,...videoApps];
  if (foodApps.some(s => normalized(s) === normalized(label)) ||
    ['com.yek.android.kfc.activitys','com.yumc.kfc.superapp'].includes(pkg ?? '')) return [label,...foodApps];
  return [label];
}

function stripApp(text: string, app: string, pkg?: string): string {
  const command = text.replace(/^(?:(?:麻烦你?|请你?|帮我|给我|我想(?:让你)?|替我)\s*)+/, '');
  const afterVerb = command.replace(/^(?:打开|启动|进入|前往|看看|查看|去|使用|用|在)\s*[,，、：:；;]?\s*/, '');
  for (const name of scopeNames(app, pkg).sort((a,b) => b.length-a.length)) {
    const base = normalized(name);
    if (!base || !normalized(afterVerb).startsWith(base)) continue;
    const tail = afterVerb.slice(name.trim().length).replace(/^\s*(?:这个)?(?:应用|软件|App)?\s*(?:里面|里|中|内|上)?\s*[,，、：:；;]?\s*/i,'');
    return tail.replace(/^(?:然后|再|帮我|请)\s*/, '');
  }
  return command;
}
function cleanQuery(raw: string) {
  const query = raw.trim().replace(/^(?:关键词|关键字)\s*[：:]?\s*/, '')
    .replace(/^(?:「([^」]+)」|“([^”]+)”|『([^』]+)』|"([^"]+)")$/, (_,a,b,c,d) => a ?? b ?? c ?? d).trim();
  if (!query || query.length > 60 || hidden.test(query) || unsafeRequest.test(query) ||
    /[,，。；;!?！？<>{}\[\]\\/]|再(?:去|打开|点击)|然后|并且|https?:|@|\d{7,}/i.test(query)) return null;
  return query;
}

/** Match the complete authorized operation. App selection and package identity are checked by the caller. */
export function parseBrowseGoal(goal: string, appLabel: string, packageName?: string): BrowseGoal | null {
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 180 || hidden.test(goal) || unsafeRequest.test(goal) ||
    typeof appLabel !== 'string' || !appLabel.trim()) return null;
  const text = stripApp(goal.trim().replace(/[。！!]+$/,'').trim(),appLabel,packageName);
  const video = text.match(/^(?:搜索(?:一下)?|搜一下|搜一搜|搜下|查找|搜)\s*(.+?)\s*[,，、;；]?\s*(?:(?:并且?|然后|再)\s*)?(?:打开|点开|点击|进入|播放|看看?)\s*(?:搜索结果(?:[里中]的?|的)?\s*)?(?:第[一1](?:个|条|项|部)|排(?:在)?第[一1](?:个|条)?|首[个条部]|头一条)\s*(?:的)?(?:视频(?:结果)?|结果(?:视频)?)$/i);
  if (video) {
    const query = cleanQuery(video[1]);
    return query ? {mode:'videoSearch',target:query,checkOnly:false} : null;
  }
  const menu = /^(?:(?:请|帮我|想)\s*)?(?:(?:找(?:到|出|一下)?|查(?:找|看|一下)?|看看?|选(?:出)?|列出|比较(?:一下)?|比一比)\s*)?(?:(?:菜单(?:里|上|中)?(?:的)?|当前(?:门店|菜单)(?:里|上|中)?(?:的)?|一个|一款|一份|价格)\s*)*(?:最便宜|最低价(?:格)?|价格最低|最实惠)(?:的)?\s*(?:一个|一款|一份)?\s*套餐(?:是哪个|是哪一个|是什么|有哪些|多少钱)?[？?]?$/.test(text) ||
    /^(?:帮我)?(?:看(?:看)?|查(?:看|一下)?|比较(?:一下)?)?(?:一下)?\s*(?:菜单(?:里|上|中)?的?)?(?:哪个|哪(?:个|款|一款|一份))套餐(?:价格)?(?:最便宜|最低)[？?]?$/.test(text);
  return menu ? {mode:'menuCompare',target:'套餐',checkOnly:false} : null;
}

type Snapshot = { revision: string; items: BrowseItem[] };
const isRole = (r: unknown): r is BrowseRole => roles.some(v => v === r);
function itemsFrom(raw: unknown): BrowseItem[] {
  if (!Array.isArray(raw) || raw.length > 240) return [];
  const valid: BrowseItem[] = [], seen = new Set<string>(), duplicate = new Set<string>();
  for (const row of raw) {
    if (!row || typeof row.id !== 'string' || !/^[a-z\d_-]{1,96}$/i.test(row.id)) continue;
    if (seen.has(row.id)) duplicate.add(row.id);
    seen.add(row.id);
    if (!isRole(row.role) || typeof row.label !== 'string' || !row.label.trim() || row.label.length > 160 ||
      hidden.test(row.label) || typeof row.clickable !== 'boolean' || typeof row.scrollable !== 'boolean' ||
      typeof row.selected !== 'boolean') continue;
    if (row.role === 'offer' && (row.clickable || !validPrice(row.priceFen))) continue;
    valid.push({id:row.id,role:row.role,label:row.label.trim(),clickable:row.clickable,scrollable:row.scrollable,selected:row.selected,
      ...(row.role === 'offer' ? {priceFen:row.priceFen} : {})});
  }
  return valid.filter(row => !duplicate.has(row.id));
}
const stateKey = ({items}: Snapshot) => JSON.stringify(items.map(x => [x.role,x.label,x.priceFen,x.clickable,x.selected,x.scrollable]));
const shortTitle = (s: string) => Array.from(s).slice(0,65).join('');
const sameText = (a: string, b: string) => a.trim().normalize('NFKC') === b.trim().normalize('NFKC');
const centsText = (fen: number) => Number.isInteger(fen/100) ? String(fen/100) : (fen/100).toFixed(2);

type Next =
  | {kind:'act'; item:BrowseItem; summary:string; scroll?:true}
  | {kind:'wait'; reason:string}
  | {kind:'end'; status:'observed'|'completed'|'unverified'; message:string};
type Ending = Extract<Next,{kind:'end'}>;
const menuEntryPreferences = [
  ['查看菜单','菜单','菜单浏览','看菜单','进入菜单','menu','view menu','browse menu'],
  ['到店自取','门店自取'],
  ['堂食','手机点餐','点餐','去点餐','自助点餐','开始点餐','堂食点餐','到店点餐'],
];
const initialPageWaitMs = 50_000;
const nextPageWaitMs = 25_000;

function videoStep(page: Snapshot, query: string, clickedTitle: string | undefined, recovering: boolean, newSearch: boolean): Next {
  const items = page.items;
  const detail = items.filter(x => x.role === 'videoDetail' && !x.clickable);
  if (detail.length) {
    if (detail.length === 1 && clickedTitle && sameText(detail[0].label,clickedTitle)) {
      return {kind:'end',status:'completed',message:'已打开「'+query+'」搜索结果中的第一个视频《'+shortTitle(detail[0].label)+'》，并核对了详情页标题。'};
    }
    return {kind:'wait',reason:clickedTitle ? '已经点开第一条结果《'+shortTitle(clickedTitle)+'》，当前详情页标题与它不一致。' :
      '当前已经在视频详情页，缺少这次搜索的首条结果作为对照。请回到搜索页后继续。'};
  }
  if (clickedTitle && !recovering) return {kind:'wait',reason:'已经点开首条结果《'+shortTitle(clickedTitle)+'》，还没有读到匹配的视频详情页标题。'};
  const searched = items.some(x => x.role === 'searchQuery' && sameText(x.label,query));
  const results = items.filter(x => x.role === 'videoResult' && x.clickable);
  if (searched && results.length === 1 && clickedTitle && !sameText(results[0].label,clickedTitle)) {
    return {kind:'end',status:'unverified',message:'上次点开的首条结果是《'+shortTitle(clickedTitle)+'》，现在首条结果的标题已经变化。'};
  }
  if (clickedTitle && searched && !newSearch) {
    return {kind:'wait',reason:'上次已点开《'+shortTitle(clickedTitle)+'》，应用仍显示相同的搜索结果，尚未读到匹配的详情页。'};
  }
  if (searched && results.length === 1) return {kind:'act',item:results[0],summary:'点开第一条视频《'+shortTitle(results[0].label)+'》'};
  const hint = items.find(x => x.role === 'browseHint');
  if (searched) return {kind:'wait',reason:hint?.label || (results.length > 1 ? '搜索结果的第一条视频无法唯一确定。' : '已提交「'+query+'」，还没有读到可打开的视频结果。')};
  const fields = items.filter(x => x.role === 'queryField');
  if (fields.length === 1) {
    const field = fields[0];
    if (!field.selected && field.clickable) return {kind:'act',item:field,summary:'在搜索框填写「'+query+'」'};
    const submits = items.filter(x => x.role === 'submitSearch' && x.clickable);
    if (field.selected && submits.length === 1) return {kind:'act',item:submits[0],summary:'提交搜索「'+query+'」'};
    return {kind:'wait',reason:hint?.label || (field.selected ? '已填入关键词，当前页面没有提供可用的搜索按钮或键盘搜索动作。' : '找到搜索框，但应用尚未允许填写关键词。')};
  }
  const entry = items.filter(x => x.role === 'searchEntry' && x.clickable);
  if (entry.length === 1) return {kind:'act',item:entry[0],summary:'打开应用内搜索'};
  return {kind:'wait',reason:hint?.label || '当前页面没有提供可识别的搜索入口或搜索框。'};
}

class MenuScan {
  readonly prior = new Map<string,Offer>();
  readonly current = new Map<string,Offer>();
  readonly categories = new Set<string>();
  private missedCategory = false;
  private hasEnteredCategory = false;
  private sawStart = false;
  private limited = false;
  private previousTruncated: boolean;
  private ambiguous = new Set<string>();
  private entriesOpened: string[] = [];

  // These are browse destinations. Neither a checkout action nor a store picker introduces a menu.
  private menuEntry(items: BrowseItem[]): Next | undefined {
    if (items.some(x => ['comboCategory','menuStart','menuEnd','menuList'].includes(x.role))) return;
    const entries = items.filter(x => x.role === 'menuEntry' && x.clickable);
    for (const labels of menuEntryPreferences) {
      const candidates = entries.filter(item => labels.includes(normalized(item.label)));
      if (!candidates.length) continue;
      if (candidates.length > 1) {
        const names = [...new Set(candidates.map(item => '「'+item.label+'」'))].join('、');
        return this.finish('当前页面有多个菜单入口（'+names+'）。请在应用里选定一个，然后说“继续”。');
      }
      const item = candidates[0];
      if (this.entriesOpened.includes(item.label)) {
        return {kind:'wait',reason:'已点开「'+item.label+'」，当前页面仍显示这个入口，套餐菜单尚未出现。'};
      }
      return {kind:'act',item,summary:'从「'+item.label+'」入口查看套餐'};
    }
  }

  enteredMenu(label: string) { this.entriesOpened.push(label); }

  constructor(checkpoint?: MenuCheckpoint) {
    for (const offer of checkpoint?.offers ?? []) this.prior.set(offer.name,offer);
    this.previousTruncated = checkpoint?.truncated ?? false;
  }

  get count() { return this.prior.size + this.current.size; }
  get canCheckpoint() { return this.count > 0 || this.limited; }

  enteredCategory(label: string, previous: BrowseItem[]) {
    this.hasEnteredCategory = true;
    if (previous.some(x => x.role === 'offer') && (!this.sawStart || !previous.some(x => x.role === 'menuEnd'))) {
      this.missedCategory = true;
    }
    this.sawStart = false;
    this.categories.add(label);
  }

  record(items: BrowseItem[]) {
    // A homepage may show promotional cards next to links to the actual menu.
    if (items.some(x => x.role === 'browseHint') || this.menuEntry(items)) return;
    if (items.some(x => x.role === 'menuLimit')) this.limited = true;
    if (items.some(x => x.role === 'menuStart')) this.sawStart = true;
    const prices = new Map<string,number>();
    for (const item of items) {
      if (item.role === 'comboCategory' && item.selected) this.categories.add(item.label);
      if (item.role !== 'offer' || item.priceFen === undefined) continue;
      this.prior.delete(item.label);
      if (prices.has(item.label) && prices.get(item.label) !== item.priceFen) {
        this.ambiguous.add(item.label);
        this.limited = true;
      }
      prices.set(item.label,item.priceFen);
    }
    for (const [name,priceFen] of prices) {
      if (this.ambiguous.has(name)) this.current.delete(name);
      else this.current.set(name,{name,priceFen});
    }
  }

  checkpoint(packageName: string): MenuCheckpoint | undefined {
    if (!this.canCheckpoint) return;
    const offers = [...this.current.values(),...this.prior.values()].sort((a,b) => a.priceFen-b.priceFen);
    return {mode:'menuCompare',packageName,offers:offers.slice(0,maxSavedOffers),
      limited:this.limited,truncated:this.previousTruncated || this.count > maxSavedOffers};
  }

  finish(reason = '', endReached = false): Ending {
    const terms = this.limited ? '部分套餐有条件价或多个标价，未参与比较。' : '';
    const priorOffers = [...this.prior.values()].sort((a,b) => a.priceFen-b.priceFen);
    const priorMin = priorOffers[0];
    const priorNote = priorMin ? '上次另读到'+(this.previousTruncated ? '至少 ' : ' ')+priorOffers.length+
      ' 项，本次尚未重新核价。上次记录中最低的是「'+shortTitle(priorMin.name)+'」，¥'+centsText(priorMin.priceFen)+'。' : '';
    const route = this.entriesOpened.map(label => '「'+label+'」').join(' → ');
    if (!this.current.size) return {kind:'end',status:'unverified',
      message:(route ? '已点开'+route+'。' : '')+(reason || '本次还没有读到能和套餐名称一一对应的明确价格。')+terms+priorNote};
    const sorted = [...this.current.values()].sort((a,b) => a.priceFen-b.priceFen);
    const cheapest = sorted[0];
    const tied = sorted.filter(o => o.priceFen === cheapest.priceFen);
    const coverage = this.missedCategory || !this.sawStart ? '尚未核实每个套餐分类都从列表开头浏览到了末尾。' : '';
    const status = endReached && !coverage && !this.limited ? 'completed' : 'observed';
    return {kind:'end',status,message:(route ? '从'+route+'进入菜单后，' : '')+'本次在菜单中读到 '+sorted.length+' 项有明确标价的套餐。'+
      (tied.length === 1 ? '其中最低的是' : '其中并列最低的有') + tied.slice(0,3).map(x=>'「'+shortTitle(x.name)+'」').join('、')+
      (tied.length > 3 ? '等 '+tied.length+' 项' : '')+'，¥'+centsText(cheapest.priceFen)+'。'+terms+coverage+
      (reason ? ' '+reason : '')+priorNote};
  }
  step(items: BrowseItem[], exhausted: boolean): Next {
    const cats = items.filter(x => x.role === 'comboCategory');
    const selected = cats.filter(x => x.selected);
    const nextCategory = cats.find(x => x.clickable && !x.selected && !this.categories.has(x.label));
    const scroll = items.filter(x => x.role === 'menuList' && x.scrollable);
    const offers = items.some(x=>x.role==='offer');
    const end = items.some(x=>x.role==='menuEnd');
    const hint = items.find(x=>x.role==='browseHint');
    if (hint) return {kind:'wait',reason:hint.label};
    const entry = this.menuEntry(items);
    if (entry) return entry;
    if (selected.length === 0 && !this.hasEnteredCategory && nextCategory) return {kind:'act',item:nextCategory,summary:'查看「'+nextCategory.label+'」分类'};
    if (!end && !exhausted && scroll.length === 1 && (offers || selected.length || this.current.size))
      return {kind:'act',item:scroll[0],scroll:true,summary:'向下查看套餐和标价'};
    if (end || exhausted || offers) {
      if (nextCategory) return {kind:'act',item:nextCategory,summary:'查看「'+nextCategory.label+'」分类'};
      return this.finish(exhausted ? '继续滚动后页面没有出现新的套餐。' : end ? '' : '当前菜单没有提供可继续翻页的列表。',end && !exhausted);
    }
    return {kind:'wait',reason:selected.length ? '已进入套餐分类，尚未读到套餐名称及其对应价格。' : '当前页面没有提供可识别的菜单入口、套餐分类或成对的名称和价格。'};
  }
}

// The native service paces observations while Ada's own activity is in the background.
export async function runBrowsePhoneGoal(options: PhoneGoalOptions, goal: BrowseGoal): Promise<GoalResult> {
  const {bridge,packageName,signal,onProgress} = options;
  const previous = restoreBrowseCheckpoint(options.resumeBrowse, packageName);
  let checkpoint = goal.mode === 'videoSearch' && previous?.mode === 'videoSearch' &&
    previous.query === goal.target ? previous : undefined;
  let recovering = !!checkpoint;
  const menu = new MenuScan(goal.mode === 'menuCompare' && previous?.mode === 'menuCompare' ? previous : undefined);
  let newSearch = false;
  let session = '', steps = 0, stopTask: Promise<void> | undefined, finalized = false;
  const history: string[] = [];
  let savedMenu = '';
  const receipt = (status:GoalResult['status'],message:string): GoalResult => ({
    status,message,steps,history:[...history],...(status === 'observed' && goal.mode === 'menuCompare' ? {partial:true as const} : {}),
    ...(goal.mode === 'menuCompare' && menu.canCheckpoint ? {browseCheckpoint:menu.checkpoint(packageName)} : checkpoint ? {browseCheckpoint:checkpoint} : {}),
  });
  const cancelled = () => receipt('stopped','你已停止本次操作。');
  const stop = () => {
    if (session && !stopTask && !finalized) stopTask = bridge.stopGoal(session).catch(() => {});
  };
  const incomplete = (reason:string) => receipt('unverified',goal.mode === 'menuCompare' ? menu.finish(reason).message : reason);
  if (signal?.aborted) return cancelled();
  signal?.addEventListener('abort',stop);
  const started = performance.now();
  let retries = 0;
  const read = async () => {
    if (performance.now()-started >= 110_000) throw new Error('已到本次浏览的时间上限。可以说「继续」。');
    const page = await bridge.observeGoal(session);
    if (page.state === 'stopped') {
      const why = typeof page.message === 'string' && page.message.length <= 180 && !hidden.test(page.message)
        ? page.message : '目标应用的前台窗口已关闭或发生切换。';
      throw new Error(why);
    }
    return page.state === 'ready' && page.revision ? {revision:page.revision,items:itemsFrom(page.items)} : null;
  };
  try {
    if (options.resumeVisible) {
      if (!bridge.resumeVisibleGoalTask) return incomplete('当前设备没有恢复应用当前页面的功能。');
      onProgress?.('正在等回到「'+options.appLabel+'」刚才的页面，如未显示请从最近任务切回。');
      session = await bridge.resumeVisibleGoalTask(packageName,goal.mode,goal.target);
    } else {
      session = await bridge.startGoalTask(packageName,goal.mode,goal.target);
    }
    if (!session) return incomplete('安卓未能建立这个应用的浏览会话。');
    if (signal?.aborted) return cancelled();
    if (!options.resumeVisible) onProgress?.(goal.mode === 'videoSearch' ? '正在查看应用内搜索入口和结果' : '正在读取菜单中的套餐名称和标价');
    let lastAction = '', lastView = '';
    let loadingMessage = '';
    const loadingTimeout = () => '上次读取「'+options.appLabel+'」时，'+loadingMessage+' 等待后仍未读到下一页。';
    // Native observations already wait in Android. A JS timer would pause while the target app is in front.
    let pageDeadline = performance.now() + initialPageWaitMs;
    while (!signal?.aborted) {
      const page = await read();
      if (signal?.aborted) break;
      if (!page) {
        if (performance.now() >= pageDeadline) return incomplete(loadingMessage ? loadingTimeout() : '等待应用加载后，仍未读到目标应用的前台页面。请查看应用当前状态后继续。');
        continue;
      }
      const loading = page.items.find(item => item.role === 'browseLoading' && !item.clickable);
      if (loading && page.items.every(item => item.role === 'browseLoading')) {
        if (loadingMessage !== loading.label) onProgress?.('正在等待「'+options.appLabel+'」。'+loading.label);
        loadingMessage = loading.label;
        if (performance.now() >= pageDeadline) return incomplete(loadingTimeout());
        continue;
      }
      if (page.items.length) loadingMessage = '';
      const view = stateKey(page);
      const sameAfterAction = lastAction !== '' && lastView === view;
      if (sameAfterAction && performance.now() < pageDeadline) continue;
      if (sameAfterAction && lastAction.startsWith('comboCategory:')) {
        return incomplete('已点击套餐分类，当前页面仍和点击前相同，尚未确认切换到了该分类。');
      }
      const exhausted = sameAfterAction && lastAction === 'scroll';
      // Only retain a price if a second read still shows the same view and revision.
      let menuVerified: Snapshot | undefined;
      if (goal.mode === 'menuCompare') {
        const check = await read();
        if (signal?.aborted) break;
        if (!check || check.revision !== page.revision || view !== stateKey(check)) {
          if (++retries >= 12) return incomplete('菜单正在变化，还无法核对这页套餐的标价。');
          continue;
        }
        menuVerified = check;
        menu.record(check.items);
        if (options.onBrowseCheckpoint && menu.canCheckpoint) {
          const saved = menu.checkpoint(packageName);
          const key = JSON.stringify(saved);
          if (saved && key !== savedMenu) {
            savedMenu = key;
            options.onBrowseCheckpoint(saved);
          }
        }
      }
      const decision = goal.mode === 'videoSearch' ? videoStep(page,goal.target,checkpoint?.title,recovering,newSearch) : menu.step(page.items,exhausted);
      if (decision.kind === 'wait') {
        const hint = page.items.find(item => item.role === 'browseHint')?.label;
        // A positive privacy, store, permission or error dialog is already an explanation.
        // A search-results view may still be loading even when its input field is visible.
        const awaitingResults = hint?.startsWith('已经提交搜索') || hint?.startsWith('结果页没有');
        if (hint && !awaitingResults) return incomplete(hint);
        if (performance.now() >= pageDeadline) return incomplete(loadingMessage ? loadingTimeout() : decision.reason);
        continue;
      }
      if (decision.kind === 'act' && steps >= 16) return incomplete('已达到本次浏览的步数上限。');
      const fresh = menuVerified ?? await read();
      if (signal?.aborted) break;
      if (!fresh || page.revision !== fresh.revision || view !== stateKey(fresh)) {
        if (++retries >= 12) return incomplete('应用界面持续变化，没有使用过期的控件。待页面稳定后可以继续。');
        continue;
      }
      if (decision.kind === 'end') {
        if (decision.status === 'unverified') return receipt('unverified',decision.message);
        await bridge.finishGoal(session,decision.message);
        finalized = true;
        return signal?.aborted ? cancelled() : receipt(decision.status,decision.message);
      }
      const item = decision.item;
      const action = decision.scroll ? 'scroll' : item.role + ':' + item.label;
      if (sameAfterAction && lastAction === action) {
        const reason = '上一步“'+decision.summary+'”之后，界面仍没有变化。';
        return incomplete(reason);
      }
      const command = decision.scroll ? {op:'scroll' as const,id:item.id,direction:'down' as const} : {op:'tap' as const,id:item.id};
      if (!await bridge.applyGoal(session,fresh.revision,command)) {
        if (++retries >= 6) return incomplete('应用没有接受这一步“'+decision.summary+'”。');
        continue;
      }
      steps++;
      pageDeadline = performance.now() + nextPageWaitMs;
      history.push(decision.summary);
      onProgress?.(decision.summary+'，正在核对页面');
      retries = 0;
      lastView = view;
      lastAction = action;
      if (item.role === 'menuEntry') menu.enteredMenu(item.label);
      if (item.role === 'comboCategory') menu.enteredCategory(item.label,fresh.items);
      if (item.role === 'submitSearch') newSearch = true;
      if (item.role === 'videoResult') {
        checkpoint = {mode:'videoSearch',packageName,query:goal.target,title:item.label};
        options.onBrowseCheckpoint?.(checkpoint);
        recovering = false;
      }
    }
    return cancelled();
  } catch (error) {
    if (signal?.aborted) return cancelled();
    const reason = error instanceof Error ? error.message : '';
    const safeReason = reason.length <= 180 && /^[\u3400-\u9fff「」《》，。、“”：！？；（）、\sA-Za-z0-9.-]+$/.test(reason) ? reason : '';
    if (safeReason === '你已停止导航。' || safeReason === '你已停止本次操作。') return cancelled();
    if (!session && options.resumeVisible) return incomplete('安卓未能恢复「'+options.appLabel+'」刚才的页面。'+safeReason);
    return incomplete(safeReason || (steps ? '重新读取目标应用时没有取得有效的界面。' : '安卓未能打开或读取所选应用，请核对前台窗口与无障碍服务。'));
  } finally {
    signal?.removeEventListener('abort',stop);
    if (!finalized) stop();
    await stopTask;
  }
}
