export type AgentId = 'ada' | 'planner' | 'writer' | `custom-agent-${string}`;
export type CustomAgent = { id: `custom-agent-${string}`; name: string; instructions: string };
export type CustomSkill = { id: string; name: string; instructions: string };
export type AgentProfile = {
  id: AgentId;
  name: string;
  icon: string;
  description: string;
  instructions: string;
  skillIds: string[];
};
export type SkillDefinition = {
  id: string;
  name: string;
  description: string;
  icon: string;
  kind: 'offline' | 'model';
  instructions: string;
};
export type SkillContext = { agentId?: AgentId; agent?: AgentProfile; skill?: SkillDefinition | null };

export const BUILTIN_SKILLS: SkillDefinition[] = [
  {
    id: 'checklist', name: '整理清单', icon: 'checklist', kind: 'offline',
    description: '把一行或多行事项排成待办清单。',
    instructions: '按原文顺序列出待办事项，保留已经勾选的项目。',
  },
  {
    id: 'stats', name: '字数统计', icon: 'spellcheck', kind: 'offline',
    description: '统计汉字、英文单词、字符和行数。',
    instructions: '分别统计汉字、英文单词、不含空白的字符以及非空行数。',
  },
  {
    id: 'summarize', name: '提炼摘要', icon: 'short-text', kind: 'model',
    description: '从原文中提取主要观点和结论。',
    instructions: '先用一句话概括原文，再按需列出关键事实、结论和未决问题。保留重要数字和限定条件，所有内容都应有原文依据。',
  },
  {
    id: 'rewrite', name: '润色改写', icon: 'edit-note', kind: 'model',
    description: '保留原意，调整文字的语气和表达。',
    instructions: '在保留原意、事实和专有名词的前提下，让表达清楚自然。遵循用户指定的受众、语气和长度，直接给出改写后的文字。',
  },
];

const builtinIds = BUILTIN_SKILLS.map(skill => skill.id);

export const AGENTS: AgentProfile[] = [
  {
    id: 'ada', name: 'Ada', icon: 'auto-awesome', description: '回答问题，协助处理日常事务。',
    instructions: '你是个人助手 Ada。用用户的语言直接回答，并根据问题选择合适的详细程度。',
    skillIds: builtinIds,
  },
  {
    id: 'planner', name: '日程规划师', icon: 'event-note', description: '梳理优先级，安排日程和待办。',
    instructions: '你是日程规划师。围绕用户的目标梳理待办和先后次序，尊重已知的时间与限制。遇到缺少的必要信息时，提出一个具体的问题。',
    skillIds: ['checklist', 'summarize'],
  },
  {
    id: 'writer', name: '写作搭档', icon: 'edit', description: '提炼要点，打磨文章和消息。',
    instructions: '你是写作搭档。围绕受众和写作目的组织文字，保持作者原意。用户要求修改时直接给出可使用的文本。',
    skillIds: ['rewrite', 'summarize', 'stats'],
  },
];

function hasCustomFields(value: unknown): value is CustomSkill {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const { id, name, instructions } = value as Partial<CustomSkill>;
  if (typeof id !== 'string' || !id.trim() || /[\u0000-\u001f\u007f]/.test(id)) return false;
  if (typeof name !== 'string' || typeof instructions !== 'string') return false;
  const title = name.trim();
  const prompt = instructions.trim();
  return title.length > 0 && title.length <= 32 && !/[\u0000-\u001f\u007f]/.test(title) &&
    prompt.length > 0 && prompt.length <= 1200 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(prompt);
}

export function isCustomAgent(value: unknown): value is CustomAgent {
  return hasCustomFields(value) && value.id.startsWith('custom-agent-') && !!value.id.slice('custom-agent-'.length).trim();
}

export function isCustomSkill(value: unknown): value is CustomSkill {
  return hasCustomFields(value) && !builtinIds.includes(value.id.trim());
}

function description(instructions: string): string {
  const singleLine = instructions.replace(/\s+/g, ' ').trim();
  const chars = Array.from(singleLine);
  return chars.length > 56 ? chars.slice(0, 55).join('') + '…' : singleLine;
}

export function getAgents(customAgents: CustomAgent[] = []): AgentProfile[] {
  const profiles = [...AGENTS];
  if (!Array.isArray(customAgents)) return profiles;
  const seen = new Set<string>();
  for (const custom of customAgents) {
    if (!isCustomAgent(custom) || seen.has(custom.id)) continue;
    seen.add(custom.id);
    profiles.push({
      id: custom.id, name: custom.name.trim(), instructions: custom.instructions.trim(),
      description: description(custom.instructions), icon: 'person', skillIds: [...builtinIds],
    });
  }
  return profiles;
}

export function getAgent(id?: string, customAgents?: CustomAgent[]): AgentProfile {
  return getAgents(customAgents).find(agent => agent.id === id) ?? AGENTS[0];
}

export function getSkills(custom: CustomSkill[] = []): SkillDefinition[] {
  const skills = [...BUILTIN_SKILLS];
  if (!Array.isArray(custom)) return skills;
  const seen = new Set<string>();
  for (const entry of custom) {
    if (!isCustomSkill(entry) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    skills.push({
      id: entry.id, name: entry.name.trim(), instructions: entry.instructions.trim(),
      description: description(entry.instructions), kind: 'model', icon: 'tune',
    });
  }
  return skills;
}

export function getSkill(id: string, custom?: CustomSkill[]): SkillDefinition | undefined {
  return getSkills(custom).find(skill => skill.id === id);
}

// In one-line lists, only split top-level delimiters. A comma in “milk, bread” or 1,500 belongs to that item.
function splitItems(text: string): string[] {
  if (/\r|\n/.test(text)) return text.split(/\r\n?|\n/);
  if (/^\d{1,3}(?:[、)]|\.\s)/.test(text)) return text.split(/\s+(?=\d{1,3}(?:[、)]|\.\s))/);
  const ends: Record<string, string> = { '“': '”', '「': '」', '『': '』', '"': '"', '(': ')', '（': '）', '[': ']', '【': '】' };
  const closers: string[] = [];
  const items: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === closers[closers.length - 1]) closers.pop();
    else if (ends[char]) closers.push(ends[char]);
    else if (!closers.length && /[、，,;；]/.test(char) && i < text.length - 1) {
      if (char === ',' && /\d/.test(text.charAt(i - 1)) && /\d/.test(text.charAt(i + 1))) continue;
      items.push(text.slice(start, i));
      start = i + 1;
    }
  }
  return [...items, text.slice(start)];
}

function checklist(input: string): string {
  const source = input.trim().replace(/^(?:请)?(?:帮我)?(?:把|将)?(?:以下|这些)?(?:事项|待办)?(?:整理(?:成|为)?(?:待办)?清单|待办清单|清单)\s*[：:]\s*/, '');
  const items: string[] = [];
  for (const raw of splitItems(source)) {
    const item = raw.trim().replace(/^(?:[-*+](?:\s+|$)|[•·]\s*|\d{1,3}[、)]\s*|\d{1,3}\.(?:\s+|(?=[\u3400-\u9fff])))/, '');
    const box = item.match(/^(☐|□|☑|✓|✔|\[[ xX]\])\s*/);
    const label = item.slice(box?.[0].length ?? 0).trim();
    if (label) items.push((box && /[☑✓✔x]/i.test(box[1]) ? '☑ ' : '☐ ') + label);
  }
  return items.length ? items.join('\n') : '请输入要整理的事项。可以每行写一项，或用顿号隔开。';
}

function isHan(point: number): boolean {
  return point === 0x3007 || (point >= 0x3400 && point <= 0x4dbf) ||
    (point >= 0x4e00 && point <= 0x9fff) || (point >= 0xf900 && point <= 0xfaff) ||
    (point >= 0x20000 && point <= 0x2a6df) || (point >= 0x2a700 && point <= 0x2ee5f) ||
    (point >= 0x2f800 && point <= 0x2fa1f) || (point >= 0x30000 && point <= 0x3347f);
}

function stats(text: string): string {
  if (!text.trim()) return '请输入要统计的文字。';
  let characters = 0;
  let han = 0;
  for (const char of text) {
    if (/\s/.test(char)) continue;
    characters++;
    if (isHan(char.codePointAt(0)!)) han++;
  }
  const words = text.normalize('NFC').match(/[A-Za-zÀ-ÖØ-öø-ɏ]+(?:['’-][A-Za-zÀ-ÖØ-öø-ɏ]+)*/g)?.length ?? 0;
  const lines = text.split(/\r\n?|\n/).filter(line => line.trim()).length;
  return ['汉字 ' + han + ' 个', '英文单词 ' + words + ' 个', '字符（不含空白）' + characters + ' 个', '非空行 ' + lines + ' 行'].join('\n');
}

export function runOfflineSkill(skill: SkillDefinition, input: string): string | null {
  if (skill.kind !== 'offline') return null;
  if (skill.id === 'checklist') return checklist(input);
  if (skill.id === 'stats') return stats(input);
  return null;
}

export function offerSkillSetup(skill: SkillDefinition): string {
  if (skill.kind === 'offline') return runOfflineSkill(skill, '') ?? '请输入要处理的文字。';
  return '「' + skill.name + '」需要模型。请在「模型设置」中连接并选择模型，然后重新发送要处理的文字。';
}
