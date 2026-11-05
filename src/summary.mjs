// What an AI summary covers and how it is asked for. Pure functions shared
// by the summary dialog (summary-ui.mjs) and the tests.
import { addDays, isDateOnly, localDate, REPEAT_LABELS } from './domain.mjs';
import { clip } from './ai.mjs';

export const MAX_RANGE_DAYS = 366;
export const RANGE_PRESETS = Object.freeze({ today: '今天', yesterday: '昨天', week: '本周', 'last-week': '上周', month: '本月', 'last-month': '上月' });
// Long prompts cost time and money and overflow small local models.
const PROMPT_BUDGET = 24000;
const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const weekday = date => WEEKDAYS[new Date(date + 'T12:00:00').getDay()];
const weekStart = date => addDays(date, -((new Date(date + 'T12:00:00').getDay() + 6) % 7));
const monthStart = date => date.slice(0, 8) + '01';
const monthEnd = date => {
  const [year, month] = date.split('-').map(Number);
  return localDate(new Date(year, month, 0, 12));
};
const dayNumber = date => {
  const [year, month, day] = date.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
};

export function presetRange(preset, today) {
  if (preset === 'today') return { start: today, end: today };
  if (preset === 'yesterday') { const day = addDays(today, -1); return { start: day, end: day }; }
  if (preset === 'week' || preset === 'last-week') {
    const start = addDays(weekStart(today), preset === 'week' ? 0 : -7);
    return { start, end: addDays(start, 6) };
  }
  if (preset === 'month') return { start: monthStart(today), end: monthEnd(today) };
  if (preset === 'last-month') { const end = addDays(monthStart(today), -1); return { start: monthStart(end), end }; }
  throw new Error('时间范围无效。');
}

export function matchingPreset(range, today) {
  return Object.keys(RANGE_PRESETS).find(preset => {
    const candidate = presetRange(preset, today);
    return candidate.start === range.start && candidate.end === range.end;
  }) ?? null;
}

/** The dates a calendar view shows: one day, a Monday-first week or a month. */
export function viewRange(view, date) {
  if (view === 'week') { const start = weekStart(date); return { start, end: addDays(start, 6) }; }
  if (view === 'month') return { start: monthStart(date), end: monthEnd(date) };
  return { start: date, end: date };
}

export const rangeDays = ({ start, end }) => dayNumber(end) - dayNumber(start) + 1;

export function checkRange(range) {
  if (!isDateOnly(range.start) || !isDateOnly(range.end)) throw new Error('请选择有效的开始和结束日期。');
  if (range.start > range.end) throw new Error('开始日期不能晚于结束日期。');
  if (rangeDays(range) > MAX_RANGE_DAYS) throw new Error('时间范围最多 ' + MAX_RANGE_DAYS + ' 天，请缩短后再生成。');
}

export function describeRange({ start, end }, today) {
  const label = (date, year) => {
    const [y, m, d] = date.split('-').map(Number);
    return (year ? y + '年' : '') + m + '月' + d + '日';
  };
  const elsewhere = start.slice(0, 4) !== today.slice(0, 4) || end.slice(0, 4) !== today.slice(0, 4);
  if (start === end) return label(start, elsewhere) + ' ' + weekday(start);
  return label(start, elsewhere) + ' – ' + label(end, elsewhere && end.slice(0, 4) !== start.slice(0, 4));
}

/**
 * Tasks a range covers: those completed in it, and those planned in it that
 * are still open or were completed outside it.
 */
export function collectSummary(tasks, { start, end }, today) {
  const within = date => date >= start && date <= end;
  const done = [], open = [], elsewhere = [];
  for (const task of tasks) {
    const completed = task.completedAt ? localDate(new Date(task.completedAt)) : null;
    if (completed && within(completed)) done.push(task);
    else if (task.dueDate && within(task.dueDate)) (completed ? elsewhere : open).push(task);
  }
  const planned = (a, b) => a.dueDate.localeCompare(b.dueDate) || (a.dueTime ?? '99:99').localeCompare(b.dueTime ?? '99:99')
    || Number(b.priority === 'high') - Number(a.priority === 'high') || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  done.sort((a, b) => a.completedAt.localeCompare(b.completedAt) || a.id.localeCompare(b.id));
  open.sort(planned);
  elsewhere.sort(planned);
  return { done, open, elsewhere, overdue: open.filter(task => task.dueDate < today).length };
}

/** The built-in output format; users may replace it in the summary dialog. */
export const DEFAULT_SUMMARY_FORMAT = [
  '1、项目执行：按参与项目总结上月工作内容及成果，例：',
  '（1）开源情报：系统开发，完成XXX、XXX功能；',
  '（2）数据治理：完成XX条文档数据审核',
  '2、科研助理：协助导师完成XXX申报书撰写；',
  '3、科研成果：完成XX专利申请并受理（以结果为向，软著、专利以受理为导向，论文以录用为导向）',
  '4、日常科研：总结自身上月的科研工作，例：阅读XX篇论文，并完成XXX实验复现。',
].join('\n');

/** Instructions for the model, ending with the format the summary follows. */
export function summarySystemPrompt(format) {
  return [
    '你是「侧记」任务工具里的总结助手。用户会提供一段时间内的任务记录，请据此用简体中文写一份简洁、具体的工作总结。',
    '要求：',
    '1. 只依据提供的记录，不要编造任务、数字或细节。',
    '2. 严格按照下面的输出格式组织内容，保留其中的编号和条目名称。格式中的“例：”、XXX、XX 等只是示意，要换成根据记录得出的实际内容，不要照抄示例；括号里的说明是写作要求，不要原样输出。',
    '3. 格式中的“上月”“本周”等时间说法，都指所选的时间范围。',
    '4. 合并相似事项，突出标记为重要的任务；记录里没有对应内容的条目写“无”。',
    '5. 不要使用表格和代码块；篇幅与记录数量相称。',
    '',
    '输出格式：',
    format || DEFAULT_SUMMARY_FORMAT,
  ].join('\n');
}

function describeTask(task, kind, context, compact) {
  const { today, categories, tags } = context;
  const date = value => value + '（' + weekday(value) + '）';
  const completed = task.completedAt ? localDate(new Date(task.completedAt)) : null;
  const planned = task.dueDate ? '计划：' + task.dueDate + (task.dueTime ? ' ' + task.dueTime : '') : '未安排日期';
  const status = kind === 'done' ? ['完成：' + date(completed), planned]
    : kind === 'open' ? [planned, task.dueDate < today ? '已逾期 ' + (dayNumber(today) - dayNumber(task.dueDate)) + ' 天' : task.dueDate === today ? '今天到期' : '']
    : [planned, '完成：' + completed + (completed < task.dueDate ? '（提前完成）' : '（期间结束后完成）')];
  const category = categories.get(task.categoryId);
  const labels = task.tagIds.map(id => tags.get(id)).filter(Boolean);
  const done = task.subtasks.filter(item => item.completed).length;
  const facts = [...status,
    category ? '分类：' + category : '',
    labels.length ? '标签：' + labels.join('、') : '',
    task.priority === 'high' ? '重要' : '',
    task.recurrence ? '重复：' + REPEAT_LABELS[task.recurrence.frequency] : '',
    compact && task.subtasks.length ? '子任务 ' + done + '/' + task.subtasks.length : '',
  ].filter(Boolean);
  if (compact) return '- ' + clip(task.title, 160) + '｜' + facts.join('｜');
  const lines = ['- ' + clip(task.title, 160), '  ' + facts.join('；')];
  if (task.subtasks.length) {
    const shown = task.subtasks.slice(0, 10).map(item => (item.completed ? '[x] ' : '[ ] ') + clip(item.title, 80));
    if (task.subtasks.length > 10) shown.push('等 ' + task.subtasks.length + ' 项');
    lines.push('  子任务（' + done + '/' + task.subtasks.length + '）：' + shown.join('；'));
  }
  if (context.includeNotes && task.notes) lines.push('  备注：' + clip(task.notes, 200));
  return lines.join('\n');
}

/** The chat messages for a summary of `range`, kept within the prompt budget. */
export function summaryRequest(state, range, { today, includeNotes = false, format = '' }) {
  checkRange(range);
  const groups = collectSummary(state.tasks, range, today);
  const context = { today, includeNotes,
    categories: new Map(state.categories.map(item => [item.id, item.name])),
    tags: new Map(state.tags.map(item => [item.id, item.name])) };
  const counts = { done: groups.done.length, open: groups.open.length, overdue: groups.overdue, elsewhere: groups.elsewhere.length };
  const span = range.start === range.end ? range.start + '（' + weekday(range.start) + '）'
    : range.start + '（' + weekday(range.start) + '）至 ' + range.end + '（' + weekday(range.end) + '）';
  const header = ['请总结以下任务记录。',
    '时间范围：' + span + '，共 ' + rangeDays(range) + ' 天',
    '今天：' + today + '（' + weekday(today) + '）',
    '概况：期间完成 ' + counts.done + ' 项；计划在期间、尚未完成 ' + counts.open + ' 项（其中已逾期 ' + counts.overdue + ' 项）；计划在期间、在期间外完成 ' + counts.elsewhere + ' 项'].join('\n');
  const sections = [['期间完成', 'done'], ['计划在期间、尚未完成', 'open'], ['计划在期间、在期间外完成', 'elsewhere']]
    .filter(([, kind]) => groups[kind].length).map(([title, kind]) => ({ title, kind, tasks: groups[kind] }));
  const build = compact => sections.map(section => ({ ...section, lines: section.tasks.map(task => describeTask(task, section.kind, context, compact)) }));
  const size = parts => header.length + parts.reduce((total, part) => total + part.title.length + 12 + part.lines.reduce((sum, line) => sum + line.length + 1, 0), 0);
  let detail = 'full', parts = build(false);
  if (size(parts) > PROMPT_BUDGET) { detail = 'compact'; parts = build(true); }
  // Still too long: drop tasks from the end of whichever section is longest.
  let total = size(parts), omitted = 0;
  while (total > PROMPT_BUDGET) {
    const longest = parts.reduce((best, part) => part.lines.length > best.lines.length ? part : best);
    if (!longest.lines.length) break;
    total -= longest.lines.pop().length + 1;
    omitted++;
  }
  const body = parts.map(part => {
    const hidden = part.tasks.length - part.lines.length;
    return ['## ' + part.title + '（' + part.tasks.length + ' 项）', ...part.lines, ...(hidden ? ['（另有 ' + hidden + ' 项因篇幅省略）'] : [])].join('\n');
  });
  const content = [header, ...body].join('\n\n') + (sections.length ? '' : '\n\n这段时间没有任务记录。');
  return { messages: [{ role: 'system', content: summarySystemPrompt(format) }, { role: 'user', content }], counts, detail, omitted };
}

const LIST_MARKERS = ['•', '◦', '▪', '▪'];

/** Splits text into inline runs: plain, `strong` or `code`. Links keep their text. */
export function parseInline(text) {
  const runs = [];
  const pattern = /(`+)([^`]+?)\1|\*\*(.+?)\*\*|__(.+?)__|\[([^\]]+)\]\([^)\s]*\)/g;
  let last = 0;
  const plain = value => { if (value) runs.push({ text: value }); };
  for (const match of text.matchAll(pattern)) {
    plain(text.slice(last, match.index));
    if (match[2] !== undefined) runs.push({ text: match[2], code: true });
    else if (match[3] !== undefined || match[4] !== undefined) runs.push({ text: match[3] ?? match[4], strong: true });
    else plain(match[5]);
    last = match.index + match[0].length;
  }
  plain(text.slice(last));
  return runs;
}

/**
 * The block structure of the Markdown a model writes: headings, nested
 * lists, quotes, rules, code and paragraphs. Tables become plain lines.
 */
export function parseMarkdown(text) {
  const blocks = [];
  const indents = [];
  let paragraph = null, quote = null, code = null;
  const close = () => { paragraph = null; quote = null; };
  for (const raw of text.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\t/g, '    ');
    if (code) {
      if (/^\s*(```|~~~)/.test(line)) code = null;
      else code.text += (code.text ? '\n' : '') + line;
      continue;
    }
    if (/^\s*(```|~~~)/.test(line)) { close(); code = { type: 'code', text: '' }; blocks.push(code); continue; }
    if (!line.trim()) { close(); continue; }
    const heading = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) { close(); indents.length = 0; blocks.push({ type: 'heading', level: heading[1].length, text: heading[2] }); continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { close(); indents.length = 0; blocks.push({ type: 'rule' }); continue; }
    const item = /^(\s*)([-*+•])\s+(.*)$/.exec(line) ?? /^(\s*)(\d{1,3}(?:[.)](?=\s)|、))\s*(.*)$/.exec(line);
    if (item) {
      close();
      const indent = item[1].length;
      while (indents.length && indents.at(-1) > indent) indents.pop();
      if (!indents.length || indents.at(-1) < indent) indents.push(indent);
      const depth = Math.min(indents.length - 1, 3);
      // Chinese numbering such as “1、” stays as written; “1)” reads as “1.”.
      const marker = !/\d/.test(item[2]) ? LIST_MARKERS[depth] : item[2].endsWith('、') ? item[2] : item[2].slice(0, -1) + '.';
      blocks.push({ type: 'item', depth, marker, text: item[3] });
      continue;
    }
    const quoted = /^\s*>\s?(.*)$/.exec(line);
    if (quoted) {
      paragraph = null;
      if (!quote) { quote = { type: 'quote', lines: [] }; blocks.push(quote); }
      quote.lines.push(quoted[1]);
      continue;
    }
    let content = line.trim();
    if (/^\|.*\|$/.test(content)) {
      if (/^\|[\s:|-]+\|$/.test(content)) continue;
      content = content.slice(1, -1).split('|').map(cell => cell.trim()).join(' · ');
    }
    // Text indented under a list item continues that item.
    const previous = blocks.at(-1);
    if (!paragraph && previous?.type === 'item' && /^\s{2,}/.test(line)) { previous.text += '\n' + content; continue; }
    quote = null;
    if (!paragraph) { indents.length = 0; paragraph = { type: 'paragraph', lines: [] }; blocks.push(paragraph); }
    paragraph.lines.push(content);
  }
  return blocks;
}
