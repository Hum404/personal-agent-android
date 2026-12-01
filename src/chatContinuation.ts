import type { ChatTask, StoredMessage } from './chatTaskTypes.ts';

function normalized(text: string) {
  return text.trim().toLowerCase().replace(/[\s，,。.!！?？、；;]+/g, '');
}

export function asksToContinue(text: string): boolean {
  const value = normalized(text);
  return /^(?:(?:请|帮我|你)?(?:继续|接着(?:做|办|弄)|再试一次|重试|再试试|接着来|接着上次的)(?:执行|完成|操作|做下去|做|一下)?[吧啊呀呗]*(?:还?(?:没|没有)(?:做完|完成|办完|弄完)(?:呢|啊|呀)?)?|还?(?:没|没有)(?:完成|做完|办完)(?:呢|啊|呀)?(?:继续(?:啊|吧|呀)?)?|continue|retry|tryagain|keepgoing)$/i.test(value);
}

export function asksWhyStopped(text: string): boolean {
  return /^(?:为什么|为啥|怎么回事|怎么了|为(?:什么|啥)(?:(?:就|会|又|还)?(?:失败了?|停了?|停止了?|不能(?:继续|做)?|没(?:有)?(?:完成|成功)))(?:呢)?|卡在哪(?:一步)?(?:了)?|whydiditstop|why)$/i.test(normalized(text));
}

export function canResume(task?: ChatTask) {
  return !!task && (task.status === 'stopped' || task.status === 'interrupted' || task.status === 'failed' ||
    task.phone?.outcome === 'partial' || task.phone?.outcome === 'failed' || task.phone?.outcome === 'stopped');
}

// Old versions sometimes stored “继续” as a standalone failed tool goal. Walk
// past those turns and explanations, but never cross a different substantive task.
export function unfinishedTask(messages: StoredMessage[], explicitId?: string): ChatTask | undefined {
  const start = explicitId ? messages.findIndex(m => m.id === explicitId && !!m.task) : messages.length - 1;
  for (let i = start; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user') {
      if (!asksToContinue(m.text) && !asksWhyStopped(m.text)) return;
      continue;
    }
    if (!m.task) {
      // Older chat replies can have no execution metadata. Their paired
      // user prompt below determines whether this was just an explanation.
      continue;
    }
    if (asksToContinue(m.task.prompt) || asksWhyStopped(m.task.prompt)) continue;
    return canResume(m.task) ? m.task : undefined;
  }
}

export function describeBlock(task: ChatTask) {
  const phone = task.phone;
  const reason = phone?.reason ?? task.steps.slice().reverse().find(step => step.status === 'failed')?.summary;
  const last = phone?.progress;
  const name = phone?.app?.label || phone?.appHint;
  if (!reason || /需要(?:你)?(?:在手机上)?亲自完成|没有可核实.{0,10}下一步|未确认到达目标页面/.test(reason)) {
    return (name ? '「' + name + '」的' : '这次') + '执行记录没有说明具体卡在哪一步。' +
      (last ? '最后记录的进度是「' + last + '」。' : '') + '原任务还在，回复「继续」可以重新检查。';
  }
  return (last && last !== reason ? '上次执行到「' + last + '」。\n' : '') + reason;
}
