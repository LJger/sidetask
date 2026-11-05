import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState } from '../src/domain.mjs';
import { checkRange, collectSummary, describeRange, matchingPreset, parseInline, parseMarkdown, presetRange, rangeDays, DEFAULT_SUMMARY_FORMAT, summarySystemPrompt, summaryRequest, viewRange } from '../src/summary.mjs';

process.env.TZ = 'Asia/Shanghai';
// 2026-09-10 is a Thursday.
const today = '2026-09-10';
let sequence = 0;
function task(fields) {
  sequence++;
  return { id: 't' + sequence, title: '任务 ' + sequence, notes: '', dueDate: null, dueTime: null, priority: 'normal', categoryId: null, tagIds: [],
    subtasks: [], reminder: null, reminderSentKey: null, recurrence: null, seriesId: null, previousId: null, completedAt: null,
    createdAt: '2026-09-01T01:00:00.000Z', updatedAt: '2026-09-01T01:00:00.000Z', ...fields };
}

test('range presets follow Monday weeks and calendar months', () => {
  assert.deepEqual(presetRange('today', today), { start: '2026-09-10', end: '2026-09-10' });
  assert.deepEqual(presetRange('yesterday', today), { start: '2026-09-09', end: '2026-09-09' });
  assert.deepEqual(presetRange('week', today), { start: '2026-09-07', end: '2026-09-13' });
  assert.deepEqual(presetRange('last-week', today), { start: '2026-08-31', end: '2026-09-06' });
  assert.deepEqual(presetRange('month', today), { start: '2026-09-01', end: '2026-09-30' });
  assert.deepEqual(presetRange('last-month', today), { start: '2026-08-01', end: '2026-08-31' });
  assert.deepEqual(presetRange('last-month', '2026-03-31'), { start: '2026-02-01', end: '2026-02-28' });
  assert.deepEqual(presetRange('week', '2026-09-13'), { start: '2026-09-07', end: '2026-09-13' });
  assert.deepEqual(presetRange('last-week', '2026-01-01'), { start: '2025-12-22', end: '2025-12-28' });
  assert.throws(() => presetRange('decade', today), /时间范围无效/);
  assert.equal(matchingPreset({ start: '2026-08-31', end: '2026-09-06' }, today), 'last-week');
  assert.equal(matchingPreset({ start: '2026-09-07', end: '2026-09-12' }, today), null);
  assert.deepEqual(viewRange('day', '2026-09-03'), { start: '2026-09-03', end: '2026-09-03' });
  assert.deepEqual(viewRange('week', '2026-09-03'), { start: '2026-08-31', end: '2026-09-06' });
  assert.deepEqual(viewRange('month', '2026-02-14'), { start: '2026-02-01', end: '2026-02-28' });
});

test('ranges are checked and described', () => {
  assert.equal(rangeDays({ start: '2026-03-01', end: '2026-03-31' }), 31);
  assert.doesNotThrow(() => checkRange({ start: '2025-09-10', end: '2026-09-10' }));
  assert.throws(() => checkRange({ start: '2025-09-09', end: '2026-09-10' }), { message: '时间范围最多 366 天，请缩短后再生成。' });
  assert.throws(() => checkRange({ start: '2026-09-11', end: '2026-09-10' }), { message: '开始日期不能晚于结束日期。' });
  assert.throws(() => checkRange({ start: '', end: '2026-09-10' }), { message: '请选择有效的开始和结束日期。' });
  assert.equal(describeRange({ start: '2026-09-07', end: '2026-09-13' }, today), '9月7日 – 9月13日');
  assert.equal(describeRange({ start: '2026-09-10', end: '2026-09-10' }, today), '9月10日 周四');
  assert.equal(describeRange({ start: '2025-12-29', end: '2026-01-04' }, today), '2025年12月29日 – 2026年1月4日');
  assert.equal(describeRange({ start: '2025-03-01', end: '2025-03-31' }, today), '2025年3月1日 – 3月31日');
});

test('a range collects completed work and the plans it held', () => {
  const range = presetRange('week', today);
  const tasks = [
    task({ title: '周三完成', dueDate: '2026-09-09', completedAt: '2026-09-09T06:00:00.000Z' }),
    // Completed late on Sunday in Shanghai: still inside the week.
    task({ title: '周日深夜完成', completedAt: '2026-09-13T15:30:00.000Z' }),
    task({ title: '下周一凌晨完成', dueDate: '2026-09-12', completedAt: '2026-09-13T16:30:00.000Z' }),
    task({ title: '提前完成', dueDate: '2026-09-11', completedAt: '2026-09-05T03:00:00.000Z' }),
    task({ title: '逾期', dueDate: '2026-09-08' }),
    task({ title: '本周稍后', dueDate: '2026-09-12', priority: 'high' }),
    task({ title: '本周稍后同日', dueDate: '2026-09-12', dueTime: '09:00' }),
    task({ title: '上周未完成', dueDate: '2026-09-04' }),
    task({ title: '未安排' }),
  ];
  const groups = collectSummary(tasks, range, today);
  assert.deepEqual(groups.done.map(item => item.title), ['周三完成', '周日深夜完成']);
  assert.deepEqual(groups.open.map(item => item.title), ['逾期', '本周稍后同日', '本周稍后']);
  assert.deepEqual(groups.elsewhere.map(item => item.title), ['提前完成', '下周一凌晨完成']);
  assert.equal(groups.overdue, 1);
});

test('the prompt describes each task with its context', () => {
  const state = emptyState();
  state.categories = [{ id: 'work', name: '工作', color: '#32654d' }];
  state.tags = [{ id: 'client', name: '客户', color: '#4676a9' }, { id: 'weekly', name: '周报', color: '#4676a9' }];
  state.tasks = [
    task({ title: '写周报', dueDate: '2026-09-08', completedAt: '2026-09-08T09:00:00.000Z', categoryId: 'work', tagIds: ['client', 'weekly'], priority: 'high',
      recurrence: { frequency: 'weekly', anchorDate: '2026-09-08', until: null }, seriesId: 'series',
      subtasks: [{ id: 's1', title: '收集数据', completed: true }, { id: 's2', title: '发送', completed: false }], notes: '第一行\n\n第二行' }),
    task({ title: '复盘会议', dueDate: '2026-09-08', dueTime: '14:00' }),
  ];
  const range = presetRange('week', today);
  const plain = summaryRequest(state, range, { today });
  assert.equal(plain.messages.length, 2);
  assert.deepEqual(plain.messages[0], { role: 'system', content: summarySystemPrompt('') });
  assert.ok(plain.messages[0].content.endsWith('输出格式：\n' + DEFAULT_SUMMARY_FORMAT));
  const custom = summaryRequest(state, range, { today, format: '## 本周完成\n## 下周计划' }).messages[0].content;
  assert.ok(custom.endsWith('输出格式：\n## 本周完成\n## 下周计划'));
  assert.ok(!custom.includes('开源情报'));
  assert.deepEqual(plain.counts, { done: 1, open: 1, overdue: 1, elsewhere: 0 });
  assert.equal(plain.detail, 'full');
  assert.equal(plain.omitted, 0);
  assert.equal(plain.messages[1].content, [
    '请总结以下任务记录。',
    '时间范围：2026-09-07（周一）至 2026-09-13（周日），共 7 天',
    '今天：2026-09-10（周四）',
    '概况：期间完成 1 项；计划在期间、尚未完成 1 项（其中已逾期 1 项）；计划在期间、在期间外完成 0 项',
    '',
    '## 期间完成（1 项）',
    '- 写周报',
    '  完成：2026-09-08（周二）；计划：2026-09-08；分类：工作；标签：客户、周报；重要；重复：每周',
    '  子任务（1/2）：[x] 收集数据；[ ] 发送',
    '',
    '## 计划在期间、尚未完成（1 项）',
    '- 复盘会议',
    '  计划：2026-09-08 14:00；已逾期 2 天',
  ].join('\n'));
  const withNotes = summaryRequest(state, range, { today, includeNotes: true }).messages[1].content;
  assert.match(withNotes, /\n {2}备注：第一行 第二行\n/);
  const empty = summaryRequest(emptyState(), presetRange('today', today), { today });
  assert.match(empty.messages[1].content, /时间范围：2026-09-10（周四），共 1 天/);
  assert.match(empty.messages[1].content, /这段时间没有任务记录。$/);
});

test('large ranges fall back to compact lines and then omit tasks evenly', () => {
  const state = emptyState();
  const subtasks = Array.from({ length: 12 }, (_, index) => ({ id: 's' + index, title: '子任务'.repeat(5) + index, completed: index % 2 === 0 }));
  state.tasks = Array.from({ length: 120 }, (_, index) => task({ title: '较长的任务名称'.repeat(4) + index, dueDate: '2026-09-0' + (1 + (index % 9)),
    completedAt: index % 3 ? '2026-09-02T02:00:00.000Z' : null, subtasks, notes: '备注'.repeat(100) }));
  const range = presetRange('month', today);
  const compact = summaryRequest(state, range, { today, includeNotes: true });
  assert.equal(compact.detail, 'compact');
  assert.equal(compact.omitted, 0);
  assert.match(compact.messages[1].content, /\n- 较长的任务名称.*｜完成：2026-09-02（周三）｜计划：2026-09-0\d｜子任务 6\/12\n/);
  assert.doesNotMatch(compact.messages[1].content, /备注：/);
  state.tasks = Array.from({ length: 1500 }, (_, index) => task({ title: '任务名称'.repeat(8) + index, dueDate: '2026-09-0' + (1 + (index % 9)),
    completedAt: index % 2 ? '2026-09-02T02:00:00.000Z' : null }));
  const trimmed = summaryRequest(state, range, { today });
  assert.ok(trimmed.omitted > 0);
  assert.ok(trimmed.messages[1].content.length < 25000);
  const hidden = [...trimmed.messages[1].content.matchAll(/（另有 (\d+) 项因篇幅省略）/g)].map(match => Number(match[1]));
  assert.equal(hidden.length, 2);
  assert.equal(hidden[0] + hidden[1], trimmed.omitted);
  assert.ok(Math.abs(hidden[0] - hidden[1]) <= 1);
});

test('model markdown becomes headings, nested lists and paragraphs', () => {
  const blocks = parseMarkdown([
    '# 本周总结', '', '整体顺利，', '完成 **5** 项。', '', '## 已完成',
    '- 工作', '  - 写完 `周报`', '    1. 发送', '- 生活', '  继续说明', '1. 第一', '2) 第二', '3、第三',
    '---', '> 提示', '| 项目 | 状态 |', '| --- | --- |', '| 周报 | 完成 |', '```', '<b>不解析</b>', '```', '1.5 小时完成',
  ].join('\n'));
  assert.deepEqual(blocks, [
    { type: 'heading', level: 1, text: '本周总结' },
    { type: 'paragraph', lines: ['整体顺利，', '完成 **5** 项。'] },
    { type: 'heading', level: 2, text: '已完成' },
    { type: 'item', depth: 0, marker: '•', text: '工作' },
    { type: 'item', depth: 1, marker: '◦', text: '写完 `周报`' },
    { type: 'item', depth: 2, marker: '1.', text: '发送' },
    { type: 'item', depth: 0, marker: '•', text: '生活\n继续说明' },
    { type: 'item', depth: 0, marker: '1.', text: '第一' },
    { type: 'item', depth: 0, marker: '2.', text: '第二' },
    { type: 'item', depth: 0, marker: '3、', text: '第三' },
    { type: 'rule' },
    { type: 'quote', lines: ['提示'] },
    { type: 'paragraph', lines: ['项目 · 状态', '周报 · 完成'] },
    { type: 'code', text: '<b>不解析</b>' },
    { type: 'paragraph', lines: ['1.5 小时完成'] },
  ]);
  assert.deepEqual(parseInline('完成 **5** 项，见 [文档](https://example.com) 与 `代码`，__重点__'), [
    { text: '完成 ' }, { text: '5', strong: true }, { text: ' 项，见 ' }, { text: '文档' }, { text: ' 与 ' }, { text: '代码', code: true }, { text: '，' }, { text: '重点', strong: true },
  ]);
  assert.deepEqual(parseInline('a * b ** c'), [{ text: 'a * b ** c' }]);
});
