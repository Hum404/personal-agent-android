import type { Conversation } from './chatTaskTypes.ts';
import { asksToContinue, canResume } from './chatContinuation.ts';

export type UnfinishedPhoneWork = {chatId:string; messageId:string; goal:string; app:string; reason:string};
export type WorkReference = Pick<UnfinishedPhoneWork,'chatId'|'messageId'>;

// New attempts for a goal supersede older failures in that conversation.
export function unfinishedPhoneWork(chats: Conversation[]): UnfinishedPhoneWork[] {
  const result: UnfinishedPhoneWork[] = [];
  for (const chat of [...chats].sort((a,b)=>b.updatedAt-a.updatedAt)) {
    const seen = new Set<string>();
    for (let i=chat.messages.length-1; i>=0; i--) {
      const m = chat.messages[i], task = m.task, phone = task?.phone;
      if (m.role !== 'assistant' || !task || !phone || asksToContinue(phone.goal)) continue;
      const key = phone.goal.trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (!canResume(task) || phone.outcome === 'verified' || phone.outcome === 'observed' ||
        /^(?:已取消这次操作|已停止。|已按你的新要求中止这一步)/.test(m.text)) continue;
      result.push({chatId:chat.id,messageId:m.id,goal:task.prompt,app:phone.app?.label || phone.appHint || '',
        reason:phone.reason || phone.progress || m.text});
    }
  }
  return result;
}

function fold(s:string) {return s.toLowerCase().replace(/[\s，,。？！!?「」]/g,'');}
export function lookupPhoneWork(prompt:string, jobs:UnfinishedPhoneWork[], freshChat:boolean, choices?:WorkReference[]) {
  const text = fold(prompt).replace(/^(?:请问|请|帮我)/,'');
  if (/^(?:(?:我|之前|上次|还有|现在|目前|上回|哪些|有什么|有哪些|什么|的|交代的|让你办的|待办|任务|事儿?|事情|还没|没有|没|办完|完成|做完|待跟进|待办的|查看|看看|列出|了|呢|一下|在跟进的)+)$/.test(text) &&
      /没办完|没做完|没完成|待跟进|在跟进/.test(text) && /哪些|什么|查看|看看|列出/.test(text)) {
    return {kind:'list' as const,jobs};
  }
  if (choices?.length) {
    const ordinal = text.match(/^(?:(?:选|接着|继续|就|是|办|做|第))*([1-9]|一|二|三|四|五|六|七|八|九)(?:个|项|件|条)?(?:吧|那个|那件)?$/)?.[1];
    if (ordinal) {
      const index = Number(ordinal) || '一二三四五六七八九'.indexOf(ordinal)+1;
      const ref = choices[index-1];
      const job = ref && jobs.find(j=>j.chatId===ref.chatId && j.messageId===ref.messageId);
      return {kind:'resume' as const,jobs:job ? [job] : []};
    }
  }
  if (freshChat && asksToContinue(prompt)) return {kind:'resume' as const,jobs};
  const reference = text.match(/^(?:继续|接着|接续|接着办|接着做)(?:办|做|处理)?(?:一下)?(?:上次|上回|之前|昨天|刚才|先前)(?:的)?(.*)$/)?.[1];
  if (reference === undefined) return null;
  const term = reference.replace(/^(?:找|查)(?=.{2})/,'').replace(/(?:那[个件条项]|这[个件条项]|的)?(?:事情|任务|那件事|那件|那个|的事|的活|吧|事)?$/,'');
  if (!term) return {kind:'resume' as const,jobs};
  return {kind:'resume' as const,jobs:jobs.filter(job=>fold(job.app+' '+job.goal).includes(term))};
}
