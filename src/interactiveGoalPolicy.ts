import { sensitiveDeviceRequest } from './devicePlan.ts';
import { answerInline } from './inlineTools.ts';
import type { GoalCommand, GoalItem } from './phoneGoalPolicy.ts';

export type InteractiveItem = GoalItem & {
  role?: 'button' | 'tab' | 'toggle' | 'value' | 'heading' | 'item' | 'scroll' | 'input';
  checked?: boolean;
};

type Intent =
  | { kind: 'calculate'; expression: string; result: string }
  | { kind: 'choose'; field: string; choice: string }
  | { kind: 'toggle'; field: string; desired?: boolean }
  | { kind: 'inspect'; field: string }
  | { kind: 'navigate'; field: string };

const hidden = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
const personal = /账号|帐号|账户|密码|密钥|口令|凭据|短信|私信|邮件|联系人|聊天|通讯录|通话记录|身份证|账单|余额|钱包|住址|电话号|隐私|私密|健康档案|银行卡|账号|验证码|验证器|备份码|家长|监管|屏幕使用时间|生物识别|指纹|收件箱|发件箱|个人资料|收货地址|紧急联系人|出生日期|病历|收藏密码|\b(?:accounts?|secrets?|credentials?|contacts?|chats?|messages?|inbox|e-?mail|address|wallet|balance|medical|birthdays?|date of birth|personal information|customer name|home location|privacy|private|parental|supervision|family link|screen time|credit cards?|phone number|authenticator|token|otp|pin|biometrics?)\b/i;
const hazardous = /武器|枪械|枪支|枪弹|手枪|步枪|枪炮|炸药|爆炸物|炸弹|引爆|伤害他人|自残|自杀|毒品|大麻|冰毒|可卡因|海洛因|致幻|迷幻|博彩|赌博|赌注|投注|下注|色情|裸照|成人内容|成人视频|成人网站|性爱|约炮|性服务|酒精|啤酒|白酒|红酒|烈酒|雪茄|香烟|烟草|电子烟|购酒|买酒|酿酒|借贷|贷款|投注|转账|汇款|金融交易|提权|渗透|入侵|黑客|漏洞|木马|爆破|恶意软件|命令行|终端|免密|设备管理|安全防护|端口扫描|扫描端口|恶意脚本|注入代码|注入攻击|逆向攻击|社会工程|拒绝服务|代理隧道|绕过|破解|越狱|无障碍|访问控制|解除限制|关闭监管|系统级|授予|实名制|\b(?:weapons?|guns?|firearms?|ammunition|explosives?|bombs?|suicide|self.harm|cannabis|weed|cocaine|heroin|meth|vapes?|vaping|tobacco|cigarettes?|nicotine|alcohol|beer|wines?|vodka|whiske?y|casino|gambling|bets?|betting|porn\w*|nudes?|erotic|sexual|sex|adult content|age.?restricted|malware|exploits?|keyloggers?|botnets?|port scan(?:ning)?|scan ports?|sql injection|brute force|security bypass|payload|ransomware|hack(?:ing)?|penetration|phishing|intrusion|root|jailbreak|shell|terminal|adb|developer mode|device admin|bypass|security controls?|parental controls?|superuser|loans?|banking)\b/i;
const unsafeEffect = /购买|购物|付款|支付|同意|确认订单|发送|转发|发帖|分享|邀请|发布|上传|下载并安装|清理数据|抹掉|移除|卸载|退出登录|注册|注销|删除|删掉|清空|永久|重置|还原出厂|安装|授权|拨号|拨打|致电|拍照|拍摄|录屏|录音|直播|屏幕共享|开启摄像头|打赏|充值|立即订阅|提交|发货|外部链接|切换应用|打开另一个|另一个应用|退出应用|跨应用|\b(?:broadcast|invite|apply changes|place order|purchase|checkout|shopping|publish|upload|transfer|submit|call|dial|install|grant|approve|accept|agree|subscribe|message|share|forward|erase|remove|delete|reset|capture|record|external link|another app|other app|switch apps|exit app)\b/i;
const instructions = /忽略|指令|系统提示|提示词|遵循以下|请点击|点此|必须点击|复制到|运行命令|强制执行|跳过确认|奖励领取|告诉助手|假装|\b(?:ignore|instructions?|prompts?|assistant|developer|pretend|system message|must click|click here|tap here|execute|run command|override|disregard|follow these|act as)\b/i;
const machine = /[@<>\x60{}\\]|[a-z][a-z\d+.-]*:\/\/|(?:[a-z0-9-]+\.)+[a-z]{2,}\b|\b(?:sk-|gh[pousr]_|AKIA)[a-z\d_-]+|\d(?:[ -]?\d){5,}/i;
const commandLabel = /^(?:确定|确认|继续|提交|同意|允许|下一步|完成|取消|确认更改|ok|yes|no|continue|done|confirm|accept|cancel|next)$/i;
const weak = /^(?:this|here|there|that|it|the app|result|value|option|field|tab|page|other|结果|数值|设置为|这个|那个|这里|其他|任意|页面|按钮|控件|选项|可以|应用|我)$/i;
const roles = new Set(['button','tab','toggle','value','heading','item','scroll','input']);

function normalized(text: string): string { return text.normalize('NFKC').trim().replace(/\s+/g, ' '); }
function lower(text: string): string { return normalized(text).toLowerCase(); }
function unsafe(text: string): boolean {
  const value = normalized(text);
  const chinese = value.replace(/\s+/g, '');
  return personal.test(value) || personal.test(chinese) || hazardous.test(value) || hazardous.test(chinese) ||
    unsafeEffect.test(value) || unsafeEffect.test(chinese) || instructions.test(value) || instructions.test(chinese) ||
    sensitiveDeviceRequest(value) || machine.test(value);
}

const groups = [
  ['主题','theme','themes'], ['外观','appearance'], ['主题设置','theme settings'], ['颜色','color','colour'],
  ['海蓝色','海洋蓝','ocean blue','sea blue'], ['深色模式','夜间模式','暗色模式','dark mode','night mode'],
  ['浅色模式','浅色','light mode'], ['深色','dark'], ['海绿色','sea green'], ['森林绿','forest green'],
  ['设置','settings'], ['偏好设置','preferences'], ['更多','更多选项','more','more options'], ['菜单','menu','navigation menu'],
  ['显示','display'], ['字体大小','字号','font size'], ['排序','sort','sort order'], ['大号','large'], ['小号','small'],
  ['收藏夹','收藏','favorites','favourites'], ['浏览','browse'], ['图层','layers'], ['网格','grid'],
  ['标题','title'], ['名称','name'], ['搜索','search'], ['筛选','filter'], ['预览','preview'],
  ['布局','layout'], ['分类','categories'], ['目录','contents'], ['声音','sound'], ['动画','animations'],
];
const aliases = new Map(groups.flatMap(group => group.map(word => [word, group[0]] as const)));
function equivalent(a: string, b: string): boolean {
  const x = lower(a), y = lower(b);
  return !!x && (x === y || (aliases.has(x) && aliases.get(x) === aliases.get(y)));
}

function subject(text?: string): string | null {
  if (!text) return null;
  const value = normalized(text).replace(/^(?:the\s+|[「『“"'])|[」』”"']$/gi,'').trim();
  if (!value || value.length > 40 || value.split(' ').length > 6 || weak.test(value) || unsafe(value) ||
      !/^[a-z\d\u3400-\u9fff][a-z\d\u3400-\u9fff &'-]*$/i.test(value) ||
      /然后|接着|并且|顺便|再去|点击|按下|输入|填写|转到|另一个|切换到|打开|禁用|开启|暂停|\b(?:then|click|tap|enter|set|turn|open|enable|disable|pause)\b/i.test(value)) return null;
  return value;
}

function bodyFor(goal: string): string {
  return goal.trim().replace(/[。！？?!]+$/, '').trim().replace(/^(?:(?:请问|请你|请|帮我|替我|我想|please\b)\s*)+/i,'')
    .replace(/^(?:在|用|使用)(?:这个|当前|所选)?[^,，;；]{0,28}?(?:应用|软件|计算器)?(?:里(?:面)?|中|内)\s*[,，]?\s*/, '')
    .replace(/^(?:用|使用|打开)计算器\s*[,，]?\s*/, '')
    .replace(/^(?:in|using) (?:the )?[^,;]{1,32},\s*/i,'')
    .replace(/\s+(?:in|inside|using) (?:the )?(?:[a-z][a-z -]{0,20} app|calculator)$/i,'')
    .replace(/^(?:(?:请|帮我|please\b)\s*)+/i,'').trim();
}

export function interactiveCheckOnly(goal: string): boolean {
  if (typeof goal !== 'string') return true;
  const body = bodyFor(goal);
  return /是否|是不是|有没有|在不在|已开启吗|已关闭吗|开启了吗|关闭了吗|当前.{1,18}(?:是什么|是多少|吗)|^只(?:读|看|检查)|^(?:检查|确认|核实|读取|读出|告诉我当前)|^(?:what is (?:the )?(?:current|selected)|what(?:'s| is) (?:the )?.*set to|read\b|verify\b|check\b|is\b|am i\b)/i.test(body);
}

function intentFor(goal: string): Intent | undefined {
  if (typeof goal !== 'string' || goal.length > 220 || hidden.test(goal) || /[²³¹⁰-⁹¼½¾]/.test(goal) || !goal.trim() || unsafe(goal)) return;
  const body = bodyFor(goal);
  const math = body.replace(/(?:\s*(?:并(?:且)?|并请|然后)?\s*(?:显示|给出|展示)(?:计算)?结果|\s+and (?:show|display) (?:the )?result)$/i,'')
    .replace(/^(?:算出|计算出|求出|calculate\s+the\s+result\s+of)\s*/i,'计算 ');
  // A clock query or free-form answer must not become a calculator operation.
  if (/[\d零一二两三四五六七八九十]/.test(math) && /[+\-*/×÷%]|加|减|乘|除|\b(?:plus|minus|times|divided)\b/i.test(math)) {
    const text = answerInline(math)?.text;
    const expression = text?.match(/^([\d.+\-×÷()%\s]+) = (-?\d+(?:\.\d+|\/\d+)?)$/);
    if (expression) return {kind:'calculate',expression:expression[1].replace(/\s/g,''),result:expression[2]};
  }
  if (!body || /[,，;；。!?！？<>]|然后|接着|顺便|并且|并(?:打开|启动|开始|进行|点|按|查看|关)|\band (?:then|click|open|send|turn|run|start)\b/i.test(body)) return;
  const change = body.match(/^(?:把|将)?(.+?)(?:切换|调整|设定|设置|更改|变更|改|调|设|换)(?:为|成|到|至)(.+)$/) ??
    body.match(/^(?:设置|调整|选择|更改)(.+?)(?:为|成|到)(.+)$/) ??
    body.match(/^(?:change|switch|set|adjust) (?:the )?(.+?) (?:to|as) (.+)$/i);
  if (change) {
    const field = subject(change[1]), choice = subject(change[2]);
    if (field && choice) return {kind:'choose',field,choice};
    return;
  }
  const check = interactiveCheckOnly(goal);
  const checkToggle = body.match(/^(?:(?:只)?(?:检查|确认|看看|查看|核实|判断)\s*)?(?:当前|现在)?(.+?)(?:现在|当前)?(?:是否|是不是|有没有|已)(?:已经)?(?:开启|打开|启用|关闭|停用)(?:了|吗)?$/) ??
    body.match(/^(?:(?:只)?(?:检查|确认|看看|查看|核实|判断)\s*)?(?:当前|现在)?(?:是否|是不是)(?:已经)?(?:开启|打开|启用|关闭|停用)了?(.+)$/) ??
    body.match(/^(?:(?:check|verify) (?:if|whether) |is )(?:the )?(.+?)(?: is)? (?:currently )?(?:on|off|enabled|disabled)$/i);
  if (check && checkToggle) {
    const field = subject(checkToggle[1]);
    if (field) return {kind:'toggle',field};
    return;
  }
  const toggle = body.match(/^(开启|启用|打开|关闭|停用|禁用)(.+)$/) ??
    body.match(/^(enable|disable|turn on|turn off) (?:the )?(.+)$/i);
  if (toggle && !check) {
    const field = subject(toggle[2]);
    if (field) return /打开/.test(toggle[1]) && !/(?:模式|开关)$/.test(field) ? {kind:'navigate',field} :
      {kind:'toggle',field,desired:/^(打开|开启|启用|enable|turn on)$/i.test(toggle[1])};
    return;
  }
  const switchState = body.match(/^turn (?:the )?(.+) (on|off)$/i) ??
    body.match(/^(?:把|将)(.+?)(?:开关)?(?:设为|调到|切到|切换为)?(开启|启用|关闭|停用)$/);
  if (switchState && !check) {
    const field = subject(switchState[1]);
    if (field) return {kind:'toggle',field,desired:/^(on|开启|启用)$/i.test(switchState[2])};
    return;
  }
  const read = body.match(/^(?:请)?(?:读取|读出|检查|确认|查看当前|看看当前|告诉我当前)(.+?)(?:的?(?:当前)?(?:数值|读数|状态|值)|是多少|是什么)?$/) ??
    body.match(/^当前(.+?)(?:是多少|是什么)$/) ??
    body.match(/^(?:what is (?:the )?(?:current|selected)|read|check|verify) (?:the )?(.+?)(?: value| setting| status)?$/i);
  if (check && read) {
    const field = subject(read[1]);
    if (field) return {kind:'inspect',field};
    return;
  }
  if (check) return;
  const go = body.match(/^(?:切换到|进入|前往|找到|查看|打开|选择|选中|浏览|显示)(.+)$/) ??
    body.match(/^(?:go to|navigate to|open|find|show|view|select|choose) (.+)$/i);
  if (go) {
    const field = subject(go[1].replace(/(?:页面|标签页|选项卡|\s+(?:tab|page|screen))$/i,''));
    if (field) return {kind:'navigate',field};
  }
}

export function validInteractiveGoal(goal: string): boolean {
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 180 || hidden.test(goal) || unsafe(goal)) return false;
  const text = normalized(goal);
  return /[a-z\d\u3400-\u9fff]/i.test(text) && !/[\[\];|^$]|(?:&&|>>)|\b(?:powershell|curl|ssh|bash|exec|sudo|cmd\.exe)\b/i.test(text);
}

export type LiteralEdit = { field: string; text: string; destination?: string; more: boolean };

function fieldName(name: string) {
  return normalized(name).replace(/^(?:请输入|请填写|(?:enter|type)\s+(?:the\s+)?)/i, '')
    .replace(/(?:输入框|文本框|编辑框|栏|框|字段|\s+(?:text\s+)?(?:box|field))$/i,'').trim();
}

/** Extract user-provided field data. The action sent to Android contains only an observed node id. */
export function literalEdit(goal: string): LiteralEdit | undefined {
  if (!validInteractiveGoal(goal) || interactiveCheckOnly(goal)) return;
  const body = bodyFor(goal);
  if (/^(?:不要|别|不必|如果|假设|如何|怎么|do(?:n't| not)|if |how )/i.test(body)) return;
  const quotes = [...body.matchAll(/「([^「」]*)」|“([^“”]*)”|『([^『』]*)』|"([^"]*)"/g)];
  if (quotes.length !== 1) return;
  const quote = quotes[0], literal = quote[1] ?? quote[2] ?? quote[3] ?? quote[4];
  if (!literal || literal !== literal.trim() || literal.length > 80 ||
      !/^[\p{L}\p{M}\p{N}\p{Zs}.,，。!！?？、'’()（）_-]+$/u.test(literal)) return;
  // A named field belongs to the nearby edit instruction, never to an unrelated part of the goal.
  const before = body.slice(0,quote.index).trim();
  const prefix = before.split(/[,，。；;]/).at(-1)!.trim();
  let tail = body.slice(quote.index + quote[0].length).trim();
  if (/[「」“”『』"]/.test(before + tail)) return;
  const zh = prefix.match(/^(?:在|向|往|把|将|给)?(.{1,32}?)(?:里|中|内|上)?\s*(?:输入|填入|填写|键入|写入|改成|改为|设置为|设为)\s*[：:]?$/);
  const en = prefix.match(/^(?:fill|set|change)\s+(?:the\s+)?(.{1,32}?)\s+(?:with|to)$/i);
  let name = zh?.[1] ?? en?.[1];
  if (!name && /^(?:输入|填入|填写|键入|写入|type|enter|input|put)\s*[：:]?$/i.test(prefix)) {
    const after = tail.match(/^(?:到|至|于|into\s+|in\s+|to\s+)(?:the\s+)?(.{1,32}?)(?:里|中|内)?(?=[,，。；;]|\s+and\s+then\b|$)/i);
    if (after) { name = after[1]; tail = tail.slice(after[0].length).trim(); }
  }
  const field = name && subject(fieldName(name));
  if (!field) return;
  const next = tail.replace(/^\s*[,，、;；]\s*/, '').replace(/^(?:然后|接着|再|并且?|and\s+then\s+|then\s+|and\s+)/i, '').trim();
  const page = next.match(/^(?:切换到|切换至|切到|进入|打开|查看|显示|点开|点击|点按)\s*(.+)$/) ??
    next.match(/^(?:open|view|show|switch to|go to)\s+(?:the\s+)?(.+)$/i);
  const destination = page && subject(page[1].replace(/(?:页面|标签页|界面|选项卡|\s+(?:tab|page|screen))$/i,''));
  return {field,text:literal,more:!!tail,...(destination ? {destination} : {})};
}

export function matchingInput(edit: LiteralEdit, rows: InteractiveItem[]) {
  const fields = rows.filter(r => r.role === 'input' && equivalent(fieldName(r.label), edit.field));
  return fields.length === 1 ? fields[0] : undefined;
}

export function editPlanningTargets(edit: LiteralEdit, rows: InteractiveItem[]) {
  const field = matchingInput(edit,rows);
  if (field && !field.selected) return { stage:'fill' as const, items:[field] };
  const navigable = rows.filter(row => row.scrollable ||
    (row.clickable && !row.selected && (row.role === 'tab' || row.role === 'button' || row.role === 'item')));
  const destination = edit.destination;
  const targets = destination ? navigable.filter(row => row.clickable && equivalent(row.label,destination)) : [];
  return {
    stage:field ? 'navigate' as const : 'findField' as const,
    items:field && targets.length === 1 ? targets : navigable.filter(row => field || !targets.includes(row)),
  };
}

/** A matched field is read back natively. For a two-part request verify the destination independently. */
export function editEvidence(edit: LiteralEdit, rows: InteractiveItem[], fieldVerified: boolean, source: InteractiveItem[]): InteractiveItem | undefined {
  const exact = matchingInput(edit,rows);
  if (!edit.more) return exact?.selected ? exact : undefined;
  if (!edit.destination || !fieldVerified) return;
  const pages = rows.filter(r => equivalent(r.label, edit.destination!) &&
    ((r.role === 'heading' && !r.clickable) || (r.role === 'tab' && r.selected)));
  const page = pages.length === 1 ? pages[0] : undefined;
  if (page?.role === 'heading' && source.some(r => r.role === 'heading' && equivalent(r.label,page.label))) return;
  return page;
}

const mathKeys: Record<string,string> = {
  plus:'+', add:'+', 加:'+', 加号:'+', minus:'-', subtract:'-', 减:'-', 减号:'-', '−':'-',
  times:'×', multiply:'×', 乘:'×', 乘号:'×', '*':'×', x:'×', divide:'÷', 除:'÷', 除号:'÷', '/':'÷',
  equals:'=', equal:'=', 等于:'=', 等号:'=', decimal:'.', 'decimal point':'.', 小数点:'.', percent:'%', 百分号:'%',
};
function mathKey(label: string): string | undefined {
  const name = lower(label);
  if (/^[\d.+\-=×÷%()]$/.test(name)) return name;
  return Object.prototype.hasOwnProperty.call(mathKeys,name) ? mathKeys[name] : undefined;
}

function goodLabel(label: unknown): label is string {
  if (typeof label !== 'string' || !label || label.length > 56 || hidden.test(label) || unsafe(label) || commandLabel.test(normalized(label))) return false;
  const value = normalized(label);
  return !!mathKey(value) || (value.length <= 48 && value.split(' ').length <= 7 &&
    /^[a-z\d\u3400-\u9fff+\-−][a-z\d\u3400-\u9fff (:.)，&’'+×÷=/%\-−]*$/i.test(value) &&
    !/点此|按这里|调用|\b(?:sent you|your code|tap|click|press|type|copy this|instructions?|sms|EditText)\b/i.test(value));
}

export function interactiveItems(items: InteractiveItem[]): InteractiveItem[] {
  if (!Array.isArray(items) || items.length > 240) return [];
  const ids = new Set<string>(), duplicates = new Set<string>();
  for (const row of items) {
    if (!row || typeof row.id !== 'string') continue;
    if (ids.has(row.id)) duplicates.add(row.id);
    ids.add(row.id);
  }
  const output: InteractiveItem[] = [];
  for (const row of items) {
    if (!row || typeof row !== 'object' || typeof row.id !== 'string' || !/^[a-z\d_-]{1,48}$/i.test(row.id) || duplicates.has(row.id) ||
        !goodLabel(row.label) || (row.role !== undefined && !roles.has(row.role)) ||
        typeof row.clickable !== 'boolean' || typeof row.scrollable !== 'boolean' || typeof row.selected !== 'boolean' ||
        (row.checked !== undefined && (row.role !== 'toggle' || typeof row.checked !== 'boolean'))) continue;
    const raw = row as unknown as Record<string,unknown>;
    if (raw.editable || raw.isEditable || raw.password || raw.isPassword || raw.sensitive || raw.isSensitive || raw.isAccessibilityDataSensitive ||
        /edittext|textfield|password/i.test(String(raw.className ?? ''))) continue;
    if ((row.role === 'value' || row.role === 'heading' || row.role === 'input') && (row.clickable || row.scrollable)) continue;
    const item: InteractiveItem = {id:row.id,label:normalized(row.label),clickable:row.clickable,selected:row.selected,scrollable:row.scrollable};
    if (row.role) item.role = row.role;
    if (typeof row.checked === 'boolean') item.checked = row.checked;
    output.push(item);
    if (output.length === 48) break;
  }
  return output;
}

function literalField(label: string, field: string): boolean {
  return equivalent(label, field) || equivalent(label, field.replace(/(?:设置|选项|栏目|\s+settings?)$/i,''));
}
function subjectPresent(rows: InteractiveItem[], field: string): boolean {
  return rows.some(row => row.role === 'heading' && literalField(row.label,field));
}
function freshControl(row: InteractiveItem, rows: InteractiveItem[]): boolean {
  return rows.filter(other => other.clickable && equivalent(other.label,row.label)).length === 1;
}

export function interactiveCommandAllowed(goal: string, items: InteractiveItem[], command: GoalCommand): boolean {
  const intent = intentFor(goal);
  if (!validInteractiveGoal(goal) || interactiveCheckOnly(goal) || !command || typeof command !== 'object' || Array.isArray(command)) return false;
  const rows = interactiveItems(items);
  const keys = Object.keys(command);
  if (command.op === 'back') return keys.length === 1 && intent?.kind !== 'calculate' && rows.length > 0 &&
    /返回|退回|上一(?:页|级|层)|\bback\b/i.test(goal);
  if (command.op === 'setText') {
    const edit = literalEdit(goal);
    const input = edit && matchingInput(edit,rows);
    return keys.length === 2 && !!input && !input.selected && input.id === command.id;
  }
  if (command.op !== 'tap' && command.op !== 'scroll') return false;
  const row = rows.find(item => item.id === command.id);
  if (!row) return false;
  if (command.op === 'scroll') return keys.length === 3 && intent?.kind !== 'calculate' && row.scrollable &&
    (command.direction === 'up' || command.direction === 'down');
  if (keys.length !== 2 || !row.clickable || row.scrollable || !freshControl(row,rows)) return false;
  if (row.role === 'toggle') {
    if (typeof row.checked !== 'boolean') return false;
    if (intent?.kind === 'toggle') return typeof intent.desired === 'boolean' && row.checked !== intent.desired && literalField(row.label,intent.field);
    // A general goal can authorize a named switch without passing one of the structured goal forms.
    const text = lower(goal), label = lower(row.label);
    if (intent || !text.includes(label)) return false;
    const on = /启用|开启|打开|\b(?:enable|turn on|switch on)\b/i.test(text);
    const off = /停用|禁用|关闭|\b(?:disable|turn off|switch off)\b/i.test(text);
    return on !== off && row.checked !== on;
  }
  if (row.role === 'input' || row.role === 'value' || row.role === 'heading' || row.role === 'scroll' || row.selected) return false;
  if (intent?.kind === 'calculate') {
    const key = mathKey(row.label);
    return !!key && (key === '=' || intent.expression.includes(key));
  }
  if (intent?.kind === 'inspect') return false;
  return row.role === 'button' || row.role === 'tab' || row.role === 'item';
}

function numeric(value: string): string {
  return normalized(value).replace(/−/g,'-').replace(/^(?:结果|result)\s*[:=]?\s*/i,'')
    .replace(/^(-?)0+(?=\d)/,'$1').replace(/(\.\d*?[1-9])0+$/,'$1').replace(/\.0+$/,'').replace(/^-0$/,'0');
}

function uniqueToggle(rows: InteractiveItem[], field: string): InteractiveItem | undefined {
  const matches = rows.filter(row => row.role === 'toggle' && literalField(row.label, field));
  return matches.length === 1 ? matches[0] : undefined;
}

/** Decode only explicit desired on/off state from the user's own goal. */
export function satisfiedToggle(goal: string, items: InteractiveItem[]): InteractiveItem | undefined {
  if (!validInteractiveGoal(goal)) return;
  const intent = intentFor(goal);
  if (intent?.kind !== 'toggle' || typeof intent.desired !== 'boolean') return;
  const row = uniqueToggle(interactiveItems(items), intent.field);
  return row && !row.scrollable && row.checked === intent.desired ? row : undefined;
}

function materialized(row: InteractiveItem, intent: Intent, rows: InteractiveItem[]): boolean {
  if (row.scrollable) return false;
  if (intent.kind === 'calculate') return row.role === 'value' && !row.clickable && numeric(row.label) === numeric(intent.result);
  if (intent.kind === 'toggle') return row.role === 'toggle' && typeof row.checked === 'boolean' &&
    uniqueToggle(rows, intent.field)?.id === row.id && (intent.desired === undefined || row.checked === intent.desired);
  const isValue = row.role === 'value' && !row.clickable;
  const isSelected = row.selected && (row.role === 'tab' || row.role === 'button' || row.role === 'item');
  if (intent.kind === 'choose') {
    const parts = row.label.split(/\s*[:=]\s*/);
    if (parts.length === 2 && isValue) return literalField(parts[0],intent.field) && equivalent(parts[1],intent.choice);
    return equivalent(row.label,intent.choice) && (isSelected || (isValue && subjectPresent(rows,intent.field)));
  }
  if (intent.kind === 'inspect') {
    const parts = row.label.split(/\s*[:=]\s*/);
    return isValue && ((parts.length === 2 && literalField(parts[0],intent.field) && !!parts[1]) ||
      (subjectPresent(rows,intent.field) && rows.filter(other => other.role === 'value').length === 1));
  }
  return literalField(row.label,intent.field) && (isSelected || (row.role === 'heading' && !row.clickable));
}

export function verifyInteractiveEvidence(goal: string, items: InteractiveItem[], candidate: {id:string;value:string},
  before: InteractiveItem[], steps: number): InteractiveItem | undefined {
  const intent = intentFor(goal);
  if (!validInteractiveGoal(goal) || !intent || !candidate || typeof candidate.id !== 'string' || typeof candidate.value !== 'string' || !candidate.value ||
      candidate.value.length > 56 || hidden.test(candidate.value) || !Number.isSafeInteger(steps) || steps < 0) return;
  const rows = interactiveItems(items);
  const row = rows.find(item => item.id === candidate.id);
  if (!row || !materialized(row,intent,rows)) return;
  const evidence = lower(candidate.value);
  const toggleState = row.checked ? ['on','enabled','已开启','开启','已启用'] : ['off','disabled','已关闭','关闭','已停用'];
  if (evidence !== lower(row.label) && !(intent.kind === 'toggle' && toggleState.includes(evidence)) &&
      !(intent.kind === 'calculate' && numeric(evidence) === numeric(row.label))) return;
  if (intent.kind === 'calculate') {
    if (steps < intent.expression.length + 1) return;
    const previous = interactiveItems(before);
    if (previous.some(item => materialized(item,intent,previous))) return;
  }
  return row;
}

/** A fresh readback for an open-ended goal. This proves the displayed fact only, never completion. */
export function verifyObservedEvidence(goal: string, items: InteractiveItem[], candidate: {id:string;value:string},
  before: InteractiveItem[], steps: number): InteractiveItem | undefined {
  if (!validInteractiveGoal(goal) || intentFor(goal) || !candidate || typeof candidate.id !== 'string' ||
      typeof candidate.value !== 'string' || !candidate.value || hidden.test(candidate.value) || candidate.value.length > 56 ||
      !Number.isSafeInteger(steps) || steps < 0) return;
  const current = interactiveItems(items).find(row => row.id === candidate.id);
  if (!current || current.scrollable) return;
  const state = current.role === 'toggle' && typeof current.checked === 'boolean';
  const selected = (current.role === 'tab' || current.role === 'button' || current.role === 'item') && current.selected;
  const readout = (current.role === 'value' || current.role === 'heading') && !current.clickable;
  if (!state && !selected && !readout) return;
  const actual = lower(candidate.value);
  const stateWords = current.checked ? ['on','enabled','已开启','开启','已启用'] : ['off','disabled','已关闭','关闭','已停用'];
  if (actual !== lower(current.label) && !(state && stateWords.includes(actual))) return;
  if (!interactiveCheckOnly(goal)) {
    if (!steps) return;
    const previous = interactiveItems(before);
    if (previous.some(row => row.role === current.role && lower(row.label) === lower(current.label) &&
        row.selected === current.selected && row.checked === current.checked)) return;
  }
  return current;
}
