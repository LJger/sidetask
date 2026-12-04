import { addDays, DEFAULT_TITLE_MAX_LENGTH, describeDate, emptyState, formatPeriod, groupTasks, localDate, MAX_TITLE_MAX_LENGTH, MIN_TITLE_MAX_LENGTH, REPEAT_LABELS, SAVED_VIEWS, selectTasks, taskCounts } from './domain.mjs';
import { createBrowserBridge } from './browser-bridge.mjs';
import { createTauriBridge } from './tauri-bridge.mjs';
import { bindWindowGestures } from './window-gestures.mjs';
import { calendarRange, shiftPeriod, periodSelection, CALENDAR_VIEWS } from './calendar.mjs';
import { CalendarProjection, calendarGrid } from './calendar-ui.mjs';
import { applyTheme, THEME_NAMES, MOTION_NAMES } from './themes.mjs';
import { SidebarMotion } from './motion.mjs';
import { TaskEditor } from './editor.mjs';
import { TaxonomyManager } from './taxonomy.mjs';
import { AiSettingsForm, SummaryDialog } from './summary-ui.mjs';
import { presetRange, viewRange } from './summary.mjs';
import { $, $$, el, icon, button, colorDot, options, message, toast, hideToast, bindToasts, Popovers, EASE, reducedMotion, syncIndicator, slideIn } from './ui.mjs';

let api, editor, manager, motion, popovers, summary, aiForm;
let aiSettings = null;
let state = emptyState();
let info = {};
let view = 'day';
let today = localDate();
let selectedDate = today, anchorDate = today, projection, previewSource, dayDialogDate;
let composerDateExplicit = false;
let followToday = true;
let pendingMutations = 0;
let searchScope = 'view';
const columnLimits = new Map();
let composer = { dueDate: today, categoryId: null, tagIds: [], priority: 'normal' };
let filters = { categoryId: undefined, tagIds: [], search: '', sort: 'priority', taskIds: undefined };
let renderLimit = 100;
let adding = false;
let savingSettings = false;
let settingsDraft = null;
let transferring = false;
let composingTarget = null;
let interactionActive = null;
let dueTarget = null;
let reordering = false;
let ready = false;
let pendingWindow;
let pendingState;
let pendingFocus = false;
const earlyActions = [];
const taskLocks = new Set();
const openSubtasks = new Set();
let taskIndex = new Map();
let categoryIndex = new Map();
let tagIndex = new Map();
let dataSignature = '';
const getTask = id => taskIndex.get(id);
function buildIndexes() {
  taskIndex = new Map(state.tasks.map(task => [task.id, task]));
  categoryIndex = new Map(state.categories.map(item => [item.id, item]));
  tagIndex = new Map(state.tags.map(item => [item.id, item]));
}
function applyState(next) {
  if (next === state) return;
  const signature = JSON.stringify([next.tasks, next.categories, next.tags]);
  const changed = signature !== dataSignature;
  const viewSettingsChanged =
    next.settings.showCompleted !== state.settings.showCompleted ||
    next.settings.allCompletedScope !== state.settings.allCompletedScope ||
    next.settings.taskSort !== state.settings.taskSort ||
    next.settings.titleMaxLength !== state.settings.titleMaxLength;
  state = next;
  dataSignature = signature;
  filters.sort = state.settings.taskSort;
  if (changed) buildIndexes();
  if (changed || viewSettingsChanged) { if (renderHold) renderQueued = true; else render(); }
  else renderSettings();
}
const selectionOptions = () => ({ ...filters, today, view, categories: state.categories, tags: state.tags });

function clearComposing() {
  if (!composingTarget) return;
  composingTarget = null;
  updateInteraction();
}
function isComposingTarget(target) {
  if (!composingTarget) return false;
  if (!composingTarget.isConnected || document.activeElement !== composingTarget) {
    composingTarget = null;
    return false;
  }
  return !target || composingTarget === target;
}

// A row leaving the list finishes its exit before the new state replaces it.
let renderHold = null;
let renderQueued = false;
function holdRender(promise) {
  let timer;
  const fallback = new Promise(resolve => { timer = setTimeout(resolve, 400); });
  const hold = Promise.race([Promise.resolve(promise).catch(() => {}), fallback]).then(() => {
    clearTimeout(timer);
    if (renderHold !== hold) return;
    renderHold = null;
    if (renderQueued) { renderQueued = false; render(); }
  });
  renderHold = hold;
}

// Coalesce renders requested within one task, keeping the widest scope asked for.
const RENDER_SCOPES = { tasks: 0, all: 1 };
let pendingRender = null;
function scheduleRender(scope = 'all') {
  if (pendingRender === null) queueMicrotask(() => {
    const requested = pendingRender;
    pendingRender = null;
    if (requested === 'all') render(); else renderTasks();
  });
  if (pendingRender === null || RENDER_SCOPES[scope] > RENDER_SCOPES[pendingRender]) pendingRender = scope;
}

function saveStatus(status) {
  const text = status === 'saving' ? '正在保存…' : status === 'error' ? '保存失败，请重试'
    : info.runtime === 'browser' ? '已保存到浏览器' : '已保存到本机';
  $('save-indicator').dataset.status = status;
  $('save-indicator').title = text;
  $('save-label').textContent = text;
}

function reportError(error, target) {
  const text = error.message || '操作失败，请重试。';
  saveStatus('error');
  if (target) message(target, text, true);
  else toast(text, null, '', 12000);
}

async function mutate(operation, target) {
  pendingMutations++; updateInteraction();
  saveStatus('saving');
  try {
    const response = await operation();
    if (response.state) applyState(response.state);
    saveStatus('saved');
    return response;
  } catch (error) { reportError(error, target); throw error; }
  finally { pendingMutations--; updateInteraction(); }
}

function positionDialogs() {
  const open = $$('dialog[open]');
  if (!open.length) return;
  const panelBounds = $('panel').getBoundingClientRect();
  for (const dialog of open) {
    const box = dialog.getBoundingClientRect();
    dialog.style.transform = 'none';
    dialog.style.left = Math.max(8, Math.min(innerWidth - box.width - 8, panelBounds.x + (panelBounds.width - box.width) / 2)) + 'px';
    dialog.style.top = Math.max(8, Math.min(innerHeight - box.height - 8, panelBounds.y + (panelBounds.height - box.height) / 2)) + 'px';
  }
}

function updateInteraction() {
  if (!api) return;
  const active = Boolean(pendingMutations || adding || savingSettings || transferring || reordering || editor?.dirty || editor?.busy || isComposingTarget() || popovers?.active || document.querySelector('dialog[open]') || $('task-title').value.trim());
  if (active !== interactionActive) {
    interactionActive = active;
    api.setInteractionActive(active).catch(() => {});
  }
}

function openDialog(id) {
  popovers.close();
  if (!$(id).open) $(id).showModal();
  positionDialogs();
  updateInteraction();
}

function openSettings(focusAi = false) {
  message('settings-message', '更改会自动保存');
  aiForm.reset();
  openDialog('settings-dialog');
  if (focusAi) $('ai-base-url').focus();
}

function renderWindow(value) {
  if (!value.expanded) {
    cancelTaskDrag();
    popovers?.close();
    $$('dialog[open]').forEach(dialog => dialog.close());
  }
  motion.render(value);
  positionDialogs();
}

function syncComposerDate() {
  if (!$('task-title').value.trim() && !composerDateExplicit && !editor?.dirty) composer.dueDate = selectedDate;
}
// Views and periods are laid out left to right; the list glides in from the
// side of the one being opened.
const VIEW_ORDER = ['day', 'week', 'month', 'all', 'completed', 'overdue', 'unscheduled'];
let slideDirection = 0;
function setView(next) {
  if (editor?.isOpen) { editor.leave(() => { editor.close(); setView(next); }); return; }
  slideDirection = Math.sign(VIEW_ORDER.indexOf(next) - VIEW_ORDER.indexOf(view));
  view = next;
  if (CALENDAR_VIEWS.includes(view)) anchorDate = selectedDate;
  if (SAVED_VIEWS.includes(view) && state.settings.calendarView !== view) {
    void api.setSettings({ calendarView: view }).catch(reportError);
  }
  popovers?.close();
  void api.setLayout(CALENDAR_VIEWS.includes(view) ? view : 'list').catch(reportError);
  renderLimit = 100; columnLimits.clear();
  $('task-scroll').scrollTop = 0;
  syncComposerDate();
  scheduleRender();
}
function chooseCalendarDate(date) {
  followToday = false;
  const previous = selectedDate;
  selectedDate = date;
  syncComposerDate();
  const grid = $('task-list').querySelector('.calendar-grid');
  if (!grid || previous === date) { render(); return; }
  // Selection only moves a highlight inside an already rendered grid; keep
  // every cell, its scroll position and the focused date button in place.
  for (const [value, selected] of [[previous, false], [date, true]]) {
    const cell = grid.querySelector('.calendar-day[data-date="' + CSS.escape(value) + '"]');
    if (!cell) continue;
    cell.classList.toggle('is-selected', selected);
    cell.querySelector('.calendar-date')?.setAttribute('aria-pressed', String(selected));
  }
  $('period-date').value = selectedDate;
  renderCounts();
  renderComposer();
}
function resetComposer() {
  composerDateExplicit = false;
  composer.priority = 'normal';
  syncComposerDate(); inheritFilters();
}
function allCompletedMonth() {
  return state.settings.allCompletedScope === 'month' ? today.slice(0, 7) : null;
}
function matchingTasks() {
  const global = !$('search-box').hidden && searchScope === 'all';
  const completedMonth = !global && view === 'all' ? allCompletedMonth() : null;
  return selectTasks(state.tasks, { ...selectionOptions(),
    view: !global && view === 'completed' ? 'completed' : 'all',
    includeCompleted: state.settings.showCompleted && (global || view !== 'overdue'),
    completedMonth,
  });
}
function visibleTasks() {
  const tasks = matchingTasks();
  if (!$('search-box').hidden && searchScope === 'all') return tasks;
  if (view === 'overdue') return tasks.filter(task => !task.completedAt && task.dueDate && task.dueDate < today);
  if (view === 'unscheduled') return tasks.filter(task => !task.dueDate);
  if (!CALENDAR_VIEWS.includes(view)) return tasks;
  const range = calendarRange(view, view === 'day' ? selectedDate : anchorDate);
  return tasks.filter(task => task.dueDate && task.dueDate >= range.start && task.dueDate <= range.end);
}
function visiblePreviews() {
  const ids = new Set(matchingTasks().map(task => task.id));
  return (projection?.previews ?? []).filter(item => ids.has(item.sourceTaskId));
}
function openPreview(item) {
  const task = getTask(item.sourceTaskId);
  if (!task) return;
  previewSource = task.id;
  $('preview-title').textContent = task.title;
  $('preview-date').textContent = '预计日期：' + item.date;
  $('preview-rule').textContent = '重复频率：' + REPEAT_LABELS[task.recurrence.frequency];
  openDialog('preview-dialog');
}
function previewRow(item) {
  const task = getTask(item.sourceTaskId);
  const row = button('预览：' + task.title + '，' + item.date, 'preview-row', () => openPreview(item));
  row.replaceChildren(el('span', 'preview-badge', '预计'), el('span', '', task.title), el('span', 'preview-time', task.dueTime ?? ''));
  return row;
}
function renderDayDialog() {
  if (!$('day-dialog').open) return;
  $('day-heading').textContent = dayDialogDate + ' 的安排';
  const tasks = matchingTasks().filter(task => task.dueDate === dayDialogDate);
  const previews = visiblePreviews().filter(item => item.date === dayDialogDate);
  $('day-tasks').replaceChildren(...tasks.slice(0, renderLimit).map(task => taskRow(task, false)), ...previews.slice(0, renderLimit).map(previewRow));
  if (tasks.length > renderLimit || previews.length > renderLimit) $('day-tasks').append(button('显示更多', 'text-button', () => { renderLimit += 100; renderDayDialog(); }));
}
function openDay(date) { dayDialogDate = date; openDialog('day-dialog'); renderDayDialog(); }
function addAt(date) {
  const open = () => {
    if ($('task-title').value.trim()) { chooseCalendarDate(date); focusComposer(); toast('已保留正在输入的任务；请先完成当前草稿。'); return; }
    followToday = false; selectedDate = date; composerDateExplicit = false; syncComposerDate();
    editor.open(null, { ...composer, dueDate: date });
  };
  editor.isOpen ? editor.leave(open) : open();
}

function inheritFilters() {
  if ($('task-title').value.trim() || editor?.dirty) return;
  composer.categoryId = filters.categoryId ?? null;
  composer.tagIds = [...filters.tagIds];
}

function clearFilters() {
  filters = { categoryId: undefined, tagIds: [], search: '', sort: filters.sort, taskIds: undefined };
  $('search-input').value = '';
  inheritFilters();
  renderLimit = 100;
  scheduleRender();
}

function ensureVisible(task) {
  if (visibleTasks().some(item => item.id === task.id)) return false;
  toast('已保存到' + (task.completedAt ? '已完成' : task.dueDate ? task.dueDate : '未安排'), () => {
    clearFilters();
    if (task.dueDate) { selectedDate = anchorDate = task.dueDate; followToday = false; }
    setView(task.completedAt ? 'completed' : task.dueDate ? 'day' : 'unscheduled');
  }, '查看');
  return true;
}

function focusComposer() {
  const focus = () => {
    const closed = editor.isOpen ? editor.close() : Promise.resolve();
    if (document.body.dataset.expanded !== 'true') { pendingFocus = true; api.toggle().catch(reportError); return; }
    closed.then(() => $('task-title').focus());
  };
  editor.isOpen ? editor.leave(focus) : focus();
}

function completionToast(response) {
  const successor = state.tasks.find(task => task.previousId === response.result.id && !task.completedAt);
  const text = successor ? '已完成 · 下次安排在' + describeDate(successor.dueDate, today).label : '已完成';
  toast(text, response.undoToken ? async () => {
    await mutate(() => api.undoCompletion(response.undoToken));
    toast('已撤销完成');
  } : null);
}

function deletionToast(response) {
  toast('任务已删除', async () => {
    const restored = await mutate(() => api.restoreTask(response.result));
    ensureVisible(restored.result);
    toast('任务已恢复');
  });
}

// Lock only the affected row's controls while its mutation is in flight. The
// state change that follows re-renders the list on its own.
function setRowBusy(id, busy) {
  if (busy) taskLocks.add(id); else taskLocks.delete(id);
  const selector = '[data-task-id="' + CSS.escape(id) + '"]';
  for (const row of $$('#task-list ' + selector + ', #day-tasks ' + selector)) {
    for (const control of row.querySelectorAll('.task-checkbox, .inline-subtask input')) {
      if (busy) control.disabled = true;
      else if (control.matches('.task-checkbox')) control.disabled = false;
      else control.disabled = row.classList.contains('is-completed');
    }
  }
}
const rowNodes = id => $$('[data-task-id="' + CSS.escape(id) + '"]').filter(node => node.matches('.task-row, .calendar-entry'));
// The check mark answers the click at once; the saved state re-renders after.
function setRowChecked(id, checked) {
  for (const row of rowNodes(id)) for (const box of row.querySelectorAll('.task-checkbox')) {
    box.classList.add('is-toggling');
    box.setAttribute('aria-checked', String(checked));
  }
}
function rowExit(id) {
  const rows = rowNodes(id);
  if (!rows.length || reducedMotion()) return null;
  const animations = rows.map(row => {
    row.style.overflow = 'hidden';
    return row.animate([{ opacity: 1, height: row.offsetHeight + 'px' },
      { opacity: 0, height: '0px', minHeight: '0px', paddingTop: '0px', paddingBottom: '0px', marginBottom: '0px' }],
    { duration: 180, easing: EASE, fill: 'forwards' });
  });
  return {
    done: Promise.all(animations.map(animation => animation.finished)).catch(() => {}),
    cancel: () => { animations.forEach(animation => animation.cancel()); rows.forEach(row => { row.style.overflow = ''; }); },
  };
}
function highlightRow(id) {
  if (reducedMotion()) return;
  for (const row of $$('#task-list [data-task-id="' + CSS.escape(id) + '"]')) {
    row.classList.add('is-new');
    row.addEventListener('animationend', () => row.classList.remove('is-new'), { once: true });
  }
}

async function toggleTask(task) {
  if (taskLocks.has(task.id)) return;
  const completing = !task.completedAt;
  const leaving = completing ? (!state.settings.showCompleted || view === 'overdue') : view === 'completed';
  setRowBusy(task.id, true);
  setRowChecked(task.id, completing);
  const exit = leaving ? rowExit(task.id) : null;
  // Let the check mark finish drawing before the saved state redraws the row.
  if (exit) holdRender(exit.done);
  else if (!reducedMotion()) holdRender(new Promise(resolve => setTimeout(resolve, 260)));
  try {
    const response = await mutate(() => api.updateTask(task.id, { completed: completing }, task.updatedAt));
    if (task.completedAt) toast(task.seriesId ? '已作为普通任务重新打开' : '已放回待办');
    else completionToast(response);
  } catch { setRowChecked(task.id, !completing); exit?.cancel(); }
  finally { setRowBusy(task.id, false); }
}

async function patchRow(task, patch) {
  if (taskLocks.has(task.id)) return;
  setRowBusy(task.id, true);
  try { await mutate(() => api.updateTask(task.id, patch, task.updatedAt)); }
  catch { /* Already reported. */ }
  finally { setRowBusy(task.id, false); }
}

function openDate(task, trigger) {
  dueTarget = task?.id ?? null;
  $('composer-date').value = task?.dueDate ?? composer.dueDate ?? '';
  const presets = { today, tomorrow: addDays(today, 1), 'next-week': addDays(today, 7), none: '' };
  $$('#due-popover [data-date]').forEach(button => {
    button.setAttribute('aria-pressed', String(presets[button.dataset.date] === $('composer-date').value));
  });
  $('due-heading').textContent = task ? '调整计划日期' : '安排日期';
  message('date-message');
  popovers.open('due-popover', trigger);
}

async function chooseDate(date) {
  if (!dueTarget) {
    composer.dueDate = date;
    composerDateExplicit = true;
    popovers.close();
    renderComposer();
    $('task-title').focus();
    return;
  }
  const task = getTask(dueTarget);
  if (!task) { popovers.close(); return; }
  if (!date && task.recurrence) {
    message('date-message', '重复任务需要日期，请在任务详情中先关闭重复。', true);
    return;
  }
  const patch = { dueDate: date, ...(!date ? { dueTime: null, reminder: null } : {}) };
  try {
    await mutate(() => api.updateTask(task.id, patch, task.updatedAt), 'date-message');
    popovers.close();
    toast('已调整日期');
  } catch { /* Keep date choices visible for correction. */ }
}

function taskMenu(task, trigger) {
  let menu = $('task-menu');
  if (!menu) { menu = el('div', 'popover task-menu'); menu.id = 'task-menu'; menu.hidden = true; document.body.append(menu); }
  const act = action => () => { popovers.close(); action(); };
  menu.replaceChildren(
    button('编辑详情', '', act(() => editor.open(getTask(task.id))), 'note'),
    button('调整日期', '', act(() => openDate(getTask(task.id), trigger)), 'calendar'),
    button(task.priority === 'high' ? '取消重要标记' : '标记为重要', '', act(() => { void patchRow(getTask(task.id), { priority: task.priority === 'high' ? 'normal' : 'high' }); }), 'flag'),
    button(task.recurrence && !task.completedAt ? '删除并停止重复' : '删除任务', 'danger', act(async () => {
      const exit = rowExit(task.id);
      if (exit) holdRender(exit.done);
      try { deletionToast(await mutate(() => api.deleteTask(task.id))); } catch { exit?.cancel(); }
    }), 'trash'),
  );
  for (const item of menu.children) item.append(document.createTextNode(item.getAttribute('aria-label')));
  popovers.open('task-menu', trigger);
}

function taskGroupKey(task) {
  if (task.completedAt) return 'completed';
  if (!task.dueDate) return 'unscheduled';
  if (task.dueDate < today) return 'overdue';
  if (task.dueDate === today) return 'today';
  return 'date:' + task.dueDate;
}

function buildGroupOrder(movedId, visibleIds, fromIndex, targetIndex) {
  const movedTask = getTask(movedId);
  if (!movedTask) return null;
  const nextVisible = [...visibleIds];
  nextVisible.splice(targetIndex, 0, nextVisible.splice(fromIndex, 1)[0]);
  const key = taskGroupKey(movedTask);
  const fullGroup = selectTasks(state.tasks, { view: 'all', today, sort: filters.sort, includeCompleted: false })
    .filter(task => taskGroupKey(task) === key)
    .map(task => task.id);
  const remaining = fullGroup.filter(id => id !== movedId);
  let insertAt = remaining.length;
  if (targetIndex === 0) {
    const afterId = nextVisible[1];
    const index = afterId ? remaining.indexOf(afterId) : 0;
    insertAt = index >= 0 ? index : 0;
  } else {
    const beforeId = nextVisible[targetIndex - 1];
    const index = beforeId ? remaining.indexOf(beforeId) : -1;
    insertAt = index >= 0 ? index + 1 : remaining.length;
  }
  remaining.splice(insertAt, 0, movedId);
  return remaining;
}

async function commitReorder(orderedIds) {
  if (!orderedIds?.length) return;
  try {
    await mutate(() => api.reorderTasks(orderedIds, true));
  } catch { /* Error already reported by mutate(). */ }
}

let activeDrag = null;
function cancelTaskDrag() {
  if (!activeDrag) return;
  const drag = activeDrag;
  activeDrag = null;
  drag.cleanup?.();
  if (drag.scrollFrame) cancelAnimationFrame(drag.scrollFrame);
  if (drag.handle.hasPointerCapture(drag.pointerId)) drag.handle.releasePointerCapture(drag.pointerId);
  $('task-list').classList.remove('is-reordering');
  for (const item of drag.items) {
    item.node.classList.remove('is-dragging');
    item.node.style.transform = '';
  }
  reordering = false;
  updateInteraction();
}

function startTaskDrag(event, handle, row) {
  if (event.button !== 0 || !event.isPrimary || activeDrag || pendingMutations) return;
  const group = row.closest('.task-group');
  if (!group) return;
  const rows = [...group.querySelectorAll(':scope > .task-row:not(.is-completed)')];
  const fromIndex = rows.indexOf(row);
  if (fromIndex < 0 || rows.length < 2) return;
  event.preventDefault();
  event.stopPropagation();
  const scroll = $('task-scroll');
  const items = rows.map(node => {
    const rect = node.getBoundingClientRect();
    return { node, id: node.dataset.taskId, top: rect.top + scroll.scrollTop, height: rect.height };
  });
  const marginBottom = parseFloat(getComputedStyle(row).marginBottom) || 0;
  const slotHeight = items[fromIndex].height + marginBottom;
  const minDy = items[0].top - items[fromIndex].top;
  const last = items[items.length - 1];
  const maxDy = (last.top + last.height) - (items[fromIndex].top + items[fromIndex].height);
  const startContentY = event.clientY + scroll.scrollTop;
  const drag = {
    handle, pointerId: event.pointerId, items, fromIndex, targetIndex: fromIndex,
    slotHeight, minDy, maxDy, startContentY, lastClientY: event.clientY,
    moved: false, scrollFrame: 0,
  };
  activeDrag = drag;
  reordering = true;
  updateInteraction();
  handle.setPointerCapture(event.pointerId);
  $('task-list').classList.add('is-reordering');
  row.classList.add('is-dragging');

  const updatePositions = clientY => {
    drag.lastClientY = clientY;
    const rawDy = (clientY + scroll.scrollTop) - drag.startContentY;
    if (!drag.moved && Math.abs(rawDy) > 3) drag.moved = true;
    const dy = Math.max(drag.minDy, Math.min(drag.maxDy, rawDy));
    const dragged = drag.items[drag.fromIndex];
    dragged.node.style.transform = 'translateY(' + dy + 'px)';
    const draggedTop = dragged.top + dy;
    const draggedBottom = draggedTop + dragged.height;
    let target = drag.fromIndex;
    if (dy > 0) {
      while (target < drag.items.length - 1) {
        const next = drag.items[target + 1];
        if (draggedBottom > next.top + next.height / 2) target++;
        else break;
      }
    } else if (dy < 0) {
      while (target > 0) {
        const prev = drag.items[target - 1];
        if (draggedTop < prev.top + prev.height / 2) target--;
        else break;
      }
    }
    drag.targetIndex = target;
    for (let index = 0; index < drag.items.length; index++) {
      if (index === drag.fromIndex) continue;
      let shift = 0;
      if (drag.fromIndex < target && index > drag.fromIndex && index <= target) shift = -drag.slotHeight;
      else if (drag.fromIndex > target && index >= target && index < drag.fromIndex) shift = drag.slotHeight;
      drag.items[index].node.style.transform = shift ? 'translateY(' + shift + 'px)' : '';
    }
  };

  const stepScroll = () => {
    if (activeDrag !== drag) return;
    const rect = scroll.getBoundingClientRect();
    const edge = 44;
    let delta = 0;
    if (drag.lastClientY < rect.top + edge) delta = -Math.ceil((rect.top + edge - drag.lastClientY) / 4);
    else if (drag.lastClientY > rect.bottom - edge) delta = Math.ceil((drag.lastClientY - (rect.bottom - edge)) / 4);
    if (delta) {
      const before = scroll.scrollTop;
      scroll.scrollTop += delta;
      if (scroll.scrollTop !== before) updatePositions(drag.lastClientY);
    }
    drag.scrollFrame = requestAnimationFrame(stepScroll);
  };
  drag.scrollFrame = requestAnimationFrame(stepScroll);

  const onMove = moveEvent => {
    if (activeDrag !== drag || moveEvent.pointerId !== drag.pointerId) return;
    moveEvent.preventDefault();
    updatePositions(moveEvent.clientY);
  };
  const cleanupListeners = () => {
    document.removeEventListener('pointermove', onMove);
    document.removeEventListener('pointerup', onUp);
    document.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('blur', onCancel);
  };
  drag.cleanup = cleanupListeners;
  const onCancel = () => { cancelTaskDrag(); };
  const onUp = upEvent => {
    if (activeDrag !== drag || upEvent.pointerId !== drag.pointerId) return;
    updatePositions(upEvent.clientY);
    const { fromIndex: from, targetIndex: to, items: list } = drag;
    cancelTaskDrag();
    if (from !== to) {
      const orderedIds = buildGroupOrder(list[from].id, list.map(item => item.id), from, to);
      void commitReorder(orderedIds);
    }
  };
  document.addEventListener('pointermove', onMove);
  document.addEventListener('pointerup', onUp);
  document.addEventListener('pointercancel', onCancel);
  window.addEventListener('blur', onCancel);
}

function nudgeTaskOrder(row, delta) {
  const group = row.closest('.task-group');
  if (!group) return;
  const rows = [...group.querySelectorAll(':scope > .task-row:not(.is-completed)')];
  const fromIndex = rows.indexOf(row);
  const targetIndex = fromIndex + delta;
  if (fromIndex < 0 || targetIndex < 0 || targetIndex >= rows.length) return;
  const orderedIds = buildGroupOrder(row.dataset.taskId, rows.map(node => node.dataset.taskId), fromIndex, targetIndex);
  void commitReorder(orderedIds);
}

function taskRow(task, reorderable = true) {
  const row = el('article', 'task-row' + (task.completedAt ? ' is-completed' : '') + (task.priority === 'high' ? ' is-important' : ''));
  row.dataset.taskId = task.id;
  const checkbox = button((task.completedAt ? '重新打开：' : '完成：') + task.title, 'task-checkbox', () => { void toggleTask(task); }, 'check');
  checkbox.setAttribute('role', 'checkbox');
  checkbox.setAttribute('aria-checked', String(Boolean(task.completedAt)));
  checkbox.dataset.action = 'complete';
  checkbox.dataset.taskId = task.id;
  checkbox.disabled = taskLocks.has(task.id);
  if (task.completedAt && task.seriesId) checkbox.title = '作为普通任务重新打开，原重复计划继续';
  const body = el('div', 'task-body');
  const title = button('编辑：' + task.title, 'task-title-button', () => editor.open(getTask(task.id)));
  title.replaceChildren(el('span', 'task-title', task.title));
  title.title = task.title;
  title.dataset.action = 'edit';
  title.dataset.taskId = task.id;
  const meta = el('div', 'task-meta');
  const due = describeDate(task.dueDate, today);
  const dateText = task.completedAt ? (localDate(new Date(task.completedAt)) === today ? '今天完成' : localDate(new Date(task.completedAt)).slice(5).replace('-', '/') + ' 完成')
    : due.label + (task.dueTime ? ' ' + task.dueTime : '');
  const date = button('调整日期：' + task.title, 'task-date ' + (task.completedAt ? 'muted' : due.tone), () => openDate(task, date));
  date.replaceChildren(icon(task.completedAt ? 'check' : 'calendar'), document.createTextNode(dateText));
  date.dataset.action = 'date';
  date.dataset.taskId = task.id;
  date.disabled = Boolean(task.completedAt);
  meta.append(date);
  const category = categoryIndex.get(task.categoryId);
  if (category) {
    const label = el('span', 'task-category');
    label.title = category.name;
    label.append(colorDot(category.color), document.createTextNode(category.name));
    meta.append(label);
  }
  if (task.subtasks.length) {
    const progress = task.subtasks.filter(item => item.completed).length + '/' + task.subtasks.length;
    const toggle = button('子任务：' + task.title + '（' + progress + '）', 'subtask-toggle', () => {
      openSubtasks.has(task.id) ? openSubtasks.delete(task.id) : openSubtasks.add(task.id);
      renderTasks();
    });
    toggle.replaceChildren(icon('list'), document.createTextNode(progress));
    toggle.setAttribute('aria-expanded', String(openSubtasks.has(task.id)));
    toggle.dataset.action = 'subtasks';
    toggle.dataset.taskId = task.id;
    meta.append(toggle);
  }
  for (const [enabled, symbol, label, className] of [
    [task.priority === 'high', 'flag', '重要', 'priority-label'],
    [task.recurrence, 'repeat', task.recurrence ? REPEAT_LABELS[task.recurrence.frequency] : '', 'repeat-label'],
    [task.reminder, 'bell', '已设提醒', 'reminder-label'],
    [task.notes, 'note', '有备注', 'note-label'],
  ]) {
    if (!enabled) continue;
    const marker = el('span', className);
    marker.title = label;
    marker.append(icon(symbol), el('span', 'sr-only', label));
    meta.append(marker);
  }
  const tags = task.tagIds.map(id => tagIndex.get(id)).filter(Boolean);
  for (const tag of tags.slice(0, 2)) {
    const label = el('span', 'task-tag', '#' + tag.name);
    label.title = tag.name;
    meta.append(label);
  }
  if (tags.length > 2) {
    const overflow = el('span', 'tag-overflow', '+' + (tags.length - 2));
    overflow.title = tags.slice(2).map(tag => tag.name).join('、');
    meta.append(overflow);
  }
  body.append(title, meta);
  const actions = el('div', 'task-actions');
  if (reorderable && !task.completedAt) {
    const drag = button('按住拖动排序：' + task.title, 'icon-button task-drag', null, 'grip');
    drag.title = '按住上下拖动调整顺序（Alt+↑/↓）';
    drag.dataset.action = 'drag';
    drag.dataset.taskId = task.id;
    drag.addEventListener('pointerdown', event => startTaskDrag(event, drag, row));
    drag.addEventListener('keydown', event => {
      if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        nudgeTaskOrder(row, event.key === 'ArrowUp' ? -1 : 1);
      }
    });
    actions.append(drag);
  }
  const more = button('更多操作：' + task.title, 'icon-button task-more', () => taskMenu(task, more), 'more');
  more.dataset.action = 'more';
  more.dataset.taskId = task.id;
  actions.append(more);
  row.append(checkbox, body, actions);
  // The row itself opens the editor, matching calendar cells. Controls keep
  // their own actions and text selection inside the title is left alone.
  row.addEventListener('click', event => {
    if (event.target.closest('button, input, label, a, select, textarea')) return;
    if (getSelection()?.toString()) return;
    editor.open(getTask(task.id));
  });
  if (openSubtasks.has(task.id)) {
    const children = el('div', 'task-subtasks');
    for (const item of task.subtasks) {
      const label = el('label', 'inline-subtask' + (item.completed ? ' is-completed' : ''));
      const input = el('input');
      input.type = 'checkbox';
      input.checked = item.completed;
      input.disabled = Boolean(task.completedAt) || taskLocks.has(task.id);
      input.setAttribute('aria-label', '子任务：' + item.title);
      input.dataset.taskId = task.id;
      input.dataset.action = 'child-' + item.id;
      input.addEventListener('change', () => {
        void patchRow(task, { subtasks: task.subtasks.map(child => child.id === item.id ? { ...child, completed: input.checked } : child) });
      });
      label.append(input, el('span', '', item.title));
      children.append(label);
    }
    row.append(children);
  }
  return row;
}

function renderTasks() {
  const focused = document.activeElement?.closest('#task-list [data-action]');
  const focusTask = focused?.dataset.taskId, focusAction = focused?.dataset.action;
  const tasks = visibleTasks();
  const global = !$('search-box').hidden && searchScope === 'all';
  const calendar = CALENDAR_VIEWS.includes(view) && !global;
  const range = calendar ? calendarRange(view, view === 'day' ? selectedDate : anchorDate) : null;
  if (range) projection?.schedule(state.tasks, range, today);
  const previews = calendar ? visiblePreviews() : [];
  const grid = calendar && view !== 'day';
  $('task-list').classList.toggle('has-calendar', grid);
  $('task-scroll').classList.toggle('calendar-scroll', grid);
  const fragment = document.createDocumentFragment();
  if (grid) {
    fragment.append(calendarGrid({ view, range, anchor: anchorDate, selected: selectedDate, today, tasks, previews,
      getTask, selectDate: chooseCalendarDate, edit: task => editor.open(task), toggle: task => { void toggleTask(task); },
      preview: openPreview, openDay, addAt, limits: columnLimits, loadMore: date => { columnLimits.set(date, (columnLimits.get(date) ?? 50) + 50); renderTasks(); } }));
  } else {
    const shown = tasks.slice(0, renderLimit);
    const completedLabel = !global && view === 'all' && state.settings.allCompletedScope === 'month' ? '本月已完成' : '已完成';
    const groups = calendar ? (shown.length ? [{ label: selectedDate, tasks: shown }] : []) : groupTasks(shown, view === 'completed' ? 'completed' : 'all', today, { completedLabel });
    const groupCounts = new Map(groupTasks(tasks, view === 'completed' ? 'completed' : 'all', today, { completedLabel }).map(group => [group.label, group.tasks.length]));
    for (const group of groups) {
      const section = el('section', 'task-group');
      const title = calendar ? (selectedDate === today ? '今天' : selectedDate) : group.label;
      const heading = el('h2', 'group-heading' + (title === '逾期' ? ' overdue' : ''), title);
      const count = calendar ? tasks.length : groupCounts.get(group.label);
      heading.append(el('span', '', String(count ?? group.tasks.length)));
      section.append(heading, ...group.tasks.map(task => taskRow(task, true))); fragment.append(section);
    }
    if (tasks.length > renderLimit) fragment.append(button('显示更多 · 还有 ' + (tasks.length - renderLimit) + ' 件', 'text-button load-more', () => { renderLimit += 100; renderTasks(); }));
    if (previews.length) {
      const group = el('section', 'task-group'); group.append(el('h2', 'group-heading', '重复计划预览'), ...previews.slice(0, renderLimit).map(previewRow));
      if (previews.length > renderLimit) group.append(button('显示更多预览', 'text-button', () => { renderLimit += 100; renderTasks(); }));
      fragment.append(group);
    }
  }
  $('task-list').replaceChildren(fragment);
  $('task-list').setAttribute('aria-labelledby', CALENDAR_VIEWS.includes(view) ? 'tab-' + view : 'more-views-trigger');
  $('empty-state').hidden = grid || tasks.length > 0 || previews.length > 0;
  slideIn([$('task-list'), $('empty-state')], slideDirection);
  slideDirection = 0;
  const filtered = filters.categoryId !== undefined || filters.tagIds.length || filters.search || filters.taskIds;
  const completedOnDay = state.tasks.filter(task => task.completedAt && localDate(new Date(task.completedAt)) === selectedDate).length;
  $('empty-title').textContent = filtered ? '没有匹配的任务' : view === 'completed' ? '还没有完成记录' : !state.tasks.length ? '还没有任务' : view === 'day' ? (completedOnDay ? '当天已完成 ' + completedOnDay + ' 项' : selectedDate === today ? '今天还没有安排' : '当天还没有安排') : view === 'overdue' ? '没有逾期任务' : view === 'unscheduled' ? '没有未安排的任务' : '任务已处理完';
  $('empty-copy').textContent = filtered ? '调整筛选条件，或扩大搜索范围。' : view === 'completed' ? '完成的任务会保留在这里。' : '记下一件要做的事，随时安排。';
  $('empty-action').textContent = filters.search && searchScope === 'view' ? '搜索全部任务' : filtered ? '清除筛选' : view === 'completed' ? '查看待办' : '添加任务';
  $('projection-status').textContent = calendar && projection?.loading ? '更新重复计划…' : '';
  renderDayDialog();
  if (focusTask && !editor.isOpen) {
    const target = $('task-list').querySelector('[data-task-id="' + CSS.escape(focusTask) + '"][data-action="' + CSS.escape(focusAction) + '"]');
    (target && !target.disabled ? target : $('task-list').querySelector('.task-checkbox:not(:disabled)') ?? $('task-title')).focus({ preventScroll: true });
  }
}

function renderTagChoices(id, selected, change) {
  const activeTag = $(id).contains(document.activeElement) ? document.activeElement.dataset.tagId : null;
  const fragment = document.createDocumentFragment();
  for (const tag of state.tags) {
    const label = el('label', 'check-option');
    const input = el('input');
    input.type = 'checkbox';
    input.checked = selected.includes(tag.id);
    input.dataset.tagId = tag.id;
    input.addEventListener('change', () => change(tag.id, input.checked));
    label.append(input, colorDot(tag.color), document.createTextNode(tag.name));
    fragment.append(label);
  }
  if (!state.tags.length) fragment.append(el('p', 'field-help', '还没有标签，可在「管理分类与标签」中创建。'));
  $(id).replaceChildren(fragment);
  if (activeTag) $(id).querySelector('[data-tag-id="' + CSS.escape(activeTag) + '"]')?.focus({ preventScroll: true });
}

function renderComposer() {
  const limit = state.settings.titleMaxLength ?? DEFAULT_TITLE_MAX_LENGTH;
  const titleInput = $('task-title');
  const length = titleInput.value.length;
  titleInput.maxLength = Math.max(limit, length);
  const counter = $('composer-title-count');
  counter.textContent = length + '/' + limit;
  counter.classList.toggle('is-over', length > limit);
  counter.classList.toggle('is-near', length <= limit && length >= Math.ceil(limit * 0.85));
  $('composer-date-label').textContent = describeDate(composer.dueDate, today).label;
  $('due-trigger').dataset.active = String(Boolean(composer.dueDate));
  $('priority-trigger').setAttribute('aria-pressed', String(composer.priority === 'high'));
  options($('composer-category'), state.categories, composer.categoryId ?? 'none', [{ value: 'none', label: '未分类' }]);
  $('composer-tags-label').textContent = composer.tagIds.length ? composer.tagIds.map(id => tagIndex.get(id)?.name).filter(Boolean).join('、') : '标签';
  $('composer-tags-trigger').dataset.active = String(composer.tagIds.length > 0);
  $('add-task').disabled = adding || !titleInput.value.trim();
  for (const id of ['task-title', 'due-trigger', 'priority-trigger', 'composer-category', 'composer-tags-trigger', 'composer-detail']) $(id).disabled = adding;
}

function renderSettings() {
  const settings = { ...state.settings, ...settingsDraft };
  applyTheme(settings.themePreset);
  for (const [name, key, variable] of [['handle', 'collapsedHandleOpacity', '--collapsed-handle-opacity'], ['panel', 'panelOpacity', '--panel-opacity']]) {
    const transparency = Math.round((1 - settings[key]) * 100);
    document.documentElement.style.setProperty(variable, String(settings[key]));
    const input = $('setting-' + name + '-transparency');
    input.value = String(transparency);
    input.setAttribute('aria-valuetext', transparency + '% 透明');
    input.disabled = savingSettings;
    $(name + '-transparency-value').textContent = transparency + '%';
  }
  $('show-completed').checked = settings.showCompleted;
  $('show-completed').disabled = savingSettings || (searchScope !== 'all' && ['completed', 'overdue'].includes(view));
  $('setting-startup-view').value = settings.startupView;
  $('setting-startup-view').disabled = savingSettings;
  $('setting-all-completed-scope').value = settings.allCompletedScope;
  $('setting-all-completed-scope').disabled = savingSettings;
  if (document.activeElement !== $('setting-title-max')) $('setting-title-max').value = String(settings.titleMaxLength);
  $('setting-title-max').disabled = savingSettings;
  for (const [id, key] of [['setting-pin', 'alwaysOnTop'], ['setting-collapse', 'autoCollapse'], ['setting-startup', 'launchAtLogin']]) {
    $(id).checked = settings[key];
    $(id).disabled = savingSettings || (key === 'launchAtLogin' && !info.canLaunchAtLogin);
  }
  if (!info.canLaunchAtLogin) $('startup-help').textContent = '在 Windows 安装版或便携版中启用';
  $$('[data-theme-choice]').forEach(button => { button.setAttribute('aria-pressed', String(button.dataset.themeChoice === settings.themePreset)); button.disabled = savingSettings; });
  $$('[data-motion-choice]').forEach(button => { button.setAttribute('aria-pressed', String(button.dataset.motionChoice === settings.motionStyle)); button.disabled = savingSettings; });
  document.body.dataset.motion = settings.motionStyle;
  $('app-version').textContent = info.version;
  $('data-folder').hidden = !info.canOpenDataFolder;
  $('export-data').disabled = transferring;
  $('import-data').disabled = transferring;
}

function renderCounts() {
  const counts = taskCounts(state.tasks, today, selectionOptions());
  const pendingMatches = selectTasks(state.tasks, { ...selectionOptions(), view: 'all' });
  const displayedMatches = selectTasks(state.tasks, { ...selectionOptions(), view: 'all', includeCompleted: state.settings.showCompleted });
  const allMatches = state.settings.allCompletedScope === 'month'
    ? selectTasks(state.tasks, { ...selectionOptions(), view: 'all', includeCompleted: state.settings.showCompleted, completedMonth: today.slice(0, 7) })
    : displayedMatches;
  counts.all = allMatches.length;
  for (const mode of CALENDAR_VIEWS) {
    const range = calendarRange(mode, mode === 'day' ? selectedDate : anchorDate);
    counts[mode] = displayedMatches.filter(task => task.dueDate && task.dueDate >= range.start && task.dueDate <= range.end).length;
  }
  $('count-overdue').textContent = pendingMatches.filter(task => task.dueDate && task.dueDate < today).length;
  $('count-unscheduled').textContent = displayedMatches.filter(task => !task.dueDate).length;
  $$('button[data-view]').forEach(tab => {
    const count = counts[tab.dataset.view];
    if ($('count-' + tab.dataset.view)) $('count-' + tab.dataset.view).textContent = count > 99 ? '99+' : String(count);
  });
  const pending = state.tasks.filter(task => !task.completedAt).length;
  $('handle-count').textContent = pending > 99 ? '99+' : String(pending);
  $('edge-handle').dataset.count = String(pending);
  motion?.updateHandleLabel();
}

function renderFilterSummary() {
  const parts = [filters.categoryId === null ? '未分类' : categoryIndex.get(filters.categoryId)?.name,
    filters.tagIds.length ? filters.tagIds.length + ' 个标签' : null, filters.search ? '“' + filters.search + '”' : null, filters.taskIds ? '提醒中的任务' : null].filter(Boolean);
  $('active-filter').hidden = !parts.length;
  $('active-filter-label').textContent = parts.join(' · ');
}

function render() {
  if (!ready) return;
  if (filters.categoryId && !categoryIndex.has(filters.categoryId)) filters.categoryId = undefined;
  if (composer.categoryId && !categoryIndex.has(composer.categoryId)) composer.categoryId = null;
  filters.tagIds = filters.tagIds.filter(id => tagIndex.has(id));
  composer.tagIds = composer.tagIds.filter(id => tagIndex.has(id));
  applyTheme(settingsDraft?.themePreset ?? state.settings.themePreset);
  renderCounts();
  const isCalendar = CALENDAR_VIEWS.includes(view);
  document.body.dataset.view = view;
  document.body.dataset.wide = String(['week', 'month'].includes(view));
  $('period-navigation').hidden = !isCalendar;
  $('period-label').textContent = isCalendar ? formatPeriod(view, anchorDate, selectedDate, today) : '';
  $('period-label').title = view === 'day' ? selectedDate + '，点击选择日期' : '点击选择日期';
  $('period-date').value = selectedDate;
  $('more-views-trigger').firstChild.textContent = isCalendar ? '更多视图' : ({ all: state.settings.showCompleted ? '全部任务' : '全部待办', completed: '已完成', overdue: '逾期任务', unscheduled: '未安排' }[view] ?? '更多视图');

  $('tab-all').firstChild.textContent = (state.settings.showCompleted ? '全部任务' : '全部待办') + ' ';
  $('search-scope').querySelector('[value="all"]').textContent = state.settings.showCompleted ? '全部任务' : '全部待办';
  $('current-date').textContent = today.replaceAll('-', '.');
  $('weekday').textContent = new Intl.DateTimeFormat('zh-CN', { weekday: 'short' }).format(new Date(today + 'T12:00:00'));
  $$('button[data-view]').forEach(tab => {
    const active = tab.dataset.view === view;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  syncIndicator(document.querySelector('.view-tabs'));
  options($('category-filter'), state.categories, filters.categoryId === undefined ? 'all' : filters.categoryId ?? 'none', [{ value: 'all', label: '全部分类' }, { value: 'none', label: '未分类' }]);
  $('tag-filter-label').textContent = filters.tagIds.length ? filters.tagIds.length + ' 标签' : '标签';
  $('tag-filter-trigger').dataset.active = String(filters.tagIds.length > 0);
  $('sort-select').value = filters.sort;
  renderFilterSummary();
  renderComposer();
  renderTagChoices('filter-tags-list', filters.tagIds, (id, checked) => {
    filters.tagIds = checked ? [...filters.tagIds, id] : filters.tagIds.filter(tag => tag !== id);
    inheritFilters(); renderLimit = 100; render();
  });
  renderTagChoices('composer-tags-list', composer.tagIds, (id, checked) => {
    composer.tagIds = checked ? [...composer.tagIds, id] : composer.tagIds.filter(tag => tag !== id);
    renderComposer();
  });
  renderTasks();
  renderSettings();
  editor.refreshReferences();
  if ($('taxonomy-dialog').open) manager.render();
  if (summary.open) summary.render();
  updateInteraction();
}

function openReminders(ids) {
  const open = () => {
    if (editor.isOpen) editor.close();
    const tasks = ids.map(getTask).filter(Boolean);
    if (tasks.length === 1) { editor.open(tasks[0]); return; }
    clearFilters();
    filters.taskIds = tasks.map(task => task.id);
    setView('all');
  };
  editor.isOpen ? editor.leave(open) : open();
}

function handleAction(action) {
  const type = typeof action === 'string' ? action : action.type;
  if (type === 'window-error') toast(action.message);
  if (type === 'settings') openSettings();
  if (type === 'new-task') focusComposer();
  if (type === 'open-reminders') openReminders(action.taskIds);
  if (type === 'reminder-notice') {
    const title = action.missed ? '错过 ' + action.taskIds.length + ' 条提醒' : action.taskIds.length + ' 条任务到期';
    toast(title, () => openReminders(action.taskIds), '查看', 0);
  }
  if (type === 'notification-error') {
    toast(action.message, action.taskIds ? () => openReminders(action.taskIds) : null, '查看', 0);
  }
}

async function changeSettings(patch) {
  if (savingSettings) return;
  savingSettings = true;
  settingsDraft = patch;
  renderSettings();
  try { await mutate(() => api.setSettings(patch), 'settings-message'); message('settings-message', '已保存'); }
  catch { /* Restore controls from saved state. */ }
  finally { savingSettings = false; settingsDraft = null; renderSettings(); }
}

function checkDate() {
  const next = localDate();
  if (next === today) return;
  if (followToday) { selectedDate = next; anchorDate = next; }
  if (composer.dueDate === today && !$('task-title').value.trim() && !composerDateExplicit) composer.dueDate = next;
  today = next;
  render();
}

function bindEvents() {
  bindToasts(reportError);
  bindWindowGestures(api, reportError);
  $('brand').addEventListener('click', () => { followToday = true; selectedDate = anchorDate = today; clearFilters(); setView('day'); });
  $('collapse-button').addEventListener('click', () => api.collapse().catch(reportError));
  $('settings-open').addEventListener('click', () => openSettings());
  $('summary-open').addEventListener('click', () => summary.show());
  $('taxonomy-open').addEventListener('click', () => { popovers.close(); manager.open(); });
  $('composer-manage-tags').addEventListener('click', () => { popovers.close(); manager.open('tags'); });
  $('tag-filter-trigger').addEventListener('click', () => popovers.open('tag-filter-popover', $('tag-filter-trigger')));
  $('composer-tags-trigger').addEventListener('click', () => popovers.open('composer-tags-popover', $('composer-tags-trigger')));
  $('filter-tags-clear').addEventListener('click', () => { filters.tagIds = []; inheritFilters(); render(); popovers.close(true); });
  $('filter-clear').addEventListener('click', clearFilters);
  $('category-filter').addEventListener('change', event => {
    filters.categoryId = event.target.value === 'all' ? undefined : event.target.value === 'none' ? null : event.target.value;
    inheritFilters(); renderLimit = 100; render();
  });
  $('sort-select').addEventListener('change', event => {
    const taskSort = event.target.value;
    filters.sort = taskSort;
    render();
    if (state.settings.taskSort !== taskSort) void api.setSettings({ taskSort }).catch(reportError);
  });
  $('composer-category').addEventListener('change', event => { composer.categoryId = event.target.value === 'none' ? null : event.target.value; });
  $('priority-trigger').addEventListener('click', () => { composer.priority = composer.priority === 'high' ? 'normal' : 'high'; renderComposer(); });
  $('due-trigger').addEventListener('click', () => openDate(null, $('due-trigger')));
  $$('[data-date]').forEach(button => button.addEventListener('click', () => {
    const kind = button.dataset.date;
    void chooseDate(kind === 'none' ? null : kind === 'tomorrow' ? addDays(today, 1) : kind === 'next-week' ? addDays(today, 7) : today);
  }));
  $('composer-date').addEventListener('change', () => {
    if ($('composer-date').validity.valid) void chooseDate($('composer-date').value || null);
  });
  $('composer-detail').addEventListener('click', () => editor.open(null, { ...composer, title: $('task-title').value }));
  $('task-title').addEventListener('input', () => { renderComposer(); updateInteraction(); });
  document.addEventListener('compositionstart', event => { composingTarget = event.target; updateInteraction(); });
  document.addEventListener('compositionend', clearComposing);
  document.addEventListener('compositioncancel', clearComposing);
  document.addEventListener('focusout', event => { if (composingTarget && event.target === composingTarget) clearComposing(); });
  document.addEventListener('pointerdown', event => { if (composingTarget && event.target !== composingTarget) clearComposing(); }, true);
  document.addEventListener('input', event => { if (composingTarget && event.isComposing === false) clearComposing(); }, true);
  window.addEventListener('blur', clearComposing);
  document.addEventListener('keydown', event => {
    if (composingTarget && event.isComposing === false && event.keyCode !== 229) clearComposing();
    if (event.key === 'Enter' && (event.isComposing || event.keyCode === 229 || isComposingTarget(event.target))) event.preventDefault();
  }, true);
  $('task-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (event.submitter) clearComposing();
    if (adding || (!event.submitter && isComposingTarget($('task-title'))) || !$('task-title').value.trim()) return;
    adding = true; renderComposer();
    try {
      const response = await mutate(() => api.addTask({ ...composer, title: $('task-title').value }));
      $('task-title').value = '';
      resetComposer();
      popovers.close();
      if (!ensureVisible(response.result)) highlightRow(response.result.id);
    } catch { /* Keep the entire draft for retry. */ }
    finally { adding = false; renderComposer(); updateInteraction(); $('task-title').focus(); }
  });
  function showSearch() { $('search-box').hidden = false; $('search-options').hidden = false; $('search-toggle').setAttribute('aria-expanded', 'true'); $('search-input').focus(); }
  function closeSearch() { searchScope = 'view'; $('search-scope').value = 'view'; $('search-box').hidden = true; $('search-options').hidden = true; $('search-toggle').setAttribute('aria-expanded', 'false'); filters.search = ''; $('search-input').value = ''; render(); }
  $('search-toggle').addEventListener('click', () => $('search-box').hidden ? showSearch() : closeSearch());
  $('search-close').addEventListener('click', () => { closeSearch(); $('search-toggle').focus(); });
  // Typing only narrows the visible list; the filter chrome, composer and
  // settings stay untouched. Composition sessions apply once they end.
  const applySearch = () => {
    const next = $('search-input').value;
    if (next === filters.search) return;
    filters.search = next;
    renderLimit = 100;
    renderCounts();
    renderFilterSummary();
    renderTasks();
  };
  $('search-input').addEventListener('input', event => { if (!event.isComposing && !isComposingTarget(event.target)) applySearch(); });
  $('search-input').addEventListener('compositionend', applySearch);
  $$('button[data-view]').forEach(tab => {
    tab.addEventListener('click', () => setView(tab.dataset.view));
    tab.addEventListener('keydown', event => {
      const tabs = $$('.view-tab[data-view]');
      let index = tabs.indexOf(tab);
      if (event.key === 'ArrowRight') index = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') index = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') index = 0;
      else if (event.key === 'End') index = tabs.length - 1;
      else return;
      event.preventDefault();
      setView(tabs[index].dataset.view);
      tabs[index].focus();
    });
  });
  $('empty-action').addEventListener('click', () => {
    if (filters.search && searchScope === 'view') { searchScope = 'all'; $('search-scope').value = 'all'; render(); }
    else if (!$('active-filter').hidden) clearFilters();
    else if (view === 'completed') setView('all');
    else focusComposer();
  });
  // Arrow keys walk the list by its completion controls; Enter opens the row.
  $('task-list').addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter'].includes(event.key)) return;
    if (event.target.closest('input, textarea, select') && event.key === 'Enter') return;
    const row = event.target.closest('.task-row');
    if (event.key === 'Enter') {
      // Focus walks the completion checkboxes, so Enter there opens the row
      // instead of activating the button; Space still toggles completion.
      if (!row || (event.target.closest('button, a') && !event.target.matches('.task-checkbox'))) return;
      event.preventDefault();
      editor.open(getTask(row.dataset.taskId));
      return;
    }
    const checkboxes = $$('#task-list .task-row .task-checkbox');
    if (!checkboxes.length) return;
    const current = row ? checkboxes.findIndex(box => box.closest('.task-row') === row) : -1;
    let index = event.key === 'Home' ? 0 : event.key === 'End' ? checkboxes.length - 1
      : event.key === 'ArrowDown' ? Math.min(checkboxes.length - 1, current + 1) : Math.max(0, current < 0 ? 0 : current - 1);
    event.preventDefault();
    checkboxes[index].focus();
  });
  $$('[data-close]').forEach(button => button.addEventListener('click', () => $(button.dataset.close).close()));
  $$('dialog').forEach(dialog => dialog.addEventListener('close', updateInteraction));
  for (const [id, key] of [['setting-pin', 'alwaysOnTop'], ['setting-collapse', 'autoCollapse'], ['setting-startup', 'launchAtLogin']]) $(id).addEventListener('change', event => { void changeSettings({ [key]: event.target.checked }); });
  $('setting-startup-view').addEventListener('change', event => { void changeSettings({ startupView: event.target.value }); });
  $('setting-all-completed-scope').addEventListener('change', event => { renderLimit = 100; void changeSettings({ allCompletedScope: event.target.value }); });
  $('setting-title-max').addEventListener('change', event => {
    const parsed = Number(event.target.value);
    if (!Number.isInteger(parsed) || parsed < MIN_TITLE_MAX_LENGTH || parsed > MAX_TITLE_MAX_LENGTH) {
      message('settings-message', '标题字数上限须在 ' + MIN_TITLE_MAX_LENGTH + ' 到 ' + MAX_TITLE_MAX_LENGTH + ' 之间。', true);
      event.target.value = String(state.settings.titleMaxLength);
      return;
    }
    void changeSettings({ titleMaxLength: parsed });
  });
  for (const [name, key] of [['handle', 'collapsedHandleOpacity'], ['panel', 'panelOpacity']]) {
    $('setting-' + name + '-transparency').addEventListener('input', event => {
      settingsDraft = { ...settingsDraft, [key]: (100 - Number(event.target.value)) / 100 };
      renderSettings();
    });
    $('setting-' + name + '-transparency').addEventListener('change', event => {
      void changeSettings({ [key]: (100 - Number(event.target.value)) / 100 });
    });
  }
  $('reset-placement').addEventListener('click', () => api.resetPlacement().catch(reportError));
  for (const [key, name] of Object.entries(THEME_NAMES)) {
    const choice = button(name, 'theme-choice theme-' + key, () => { void changeSettings({ themePreset: key }); });
    choice.dataset.themeChoice = key; choice.append(el('span', 'theme-swatch'));
    $('theme-presets').append(choice);
  }
  for (const [key, name] of Object.entries(MOTION_NAMES)) {
    const choice = button(name, 'motion-choice motion-' + key, () => { void changeSettings({ motionStyle: key }); });
    choice.dataset.motionChoice = key;
    const swatch = el('span', 'motion-swatch');
    swatch.append(el('i', 'motion-swatch-handle'), el('i', 'motion-swatch-panel'));
    choice.prepend(swatch);
    $('motion-presets').append(choice);
  }
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(state.settings.themePreset));
  $('more-views-trigger').addEventListener('click', () => popovers.open('more-views', $('more-views-trigger')));
  $('backlog-overdue').addEventListener('click', () => setView('overdue'));
  $('backlog-unscheduled').addEventListener('click', () => setView('unscheduled'));
  for (const [id, direction] of [['period-prev', -1], ['period-next', 1]]) $(id).addEventListener('click', () => {
    followToday = false; anchorDate = shiftPeriod(view, anchorDate, direction); slideDirection = direction;
    selectedDate = periodSelection(view, anchorDate, today); syncComposerDate(); columnLimits.clear(); renderLimit = 100; render();
  });
  $('period-today').addEventListener('click', () => { followToday = true; slideDirection = Math.sign(today.localeCompare(anchorDate)); selectedDate = anchorDate = today; syncComposerDate(); render(); });
  $('period-label').addEventListener('click', () => {
    const input = $('period-date');
    // The native picker keeps the page tidy; browsers without it fall back to
    // the inline field so the date stays reachable.
    if (typeof input.showPicker === 'function') {
      input.hidden = false; input.classList.add('is-picker-only');
      try { input.showPicker(); return; }
      catch { input.classList.remove('is-picker-only'); input.focus(); return; }
    }
    input.hidden = !input.hidden;
    if (!input.hidden) input.focus();
  });
  $('period-date').addEventListener('blur', () => { if ($('period-date').classList.contains('is-picker-only')) { $('period-date').hidden = true; $('period-date').classList.remove('is-picker-only'); } });
  $('period-date').addEventListener('change', event => {
    if (!event.target.value || !event.target.validity.valid) return;
    followToday = false; selectedDate = anchorDate = event.target.value; syncComposerDate(); render();
    if (event.target.classList.contains('is-picker-only')) { event.target.hidden = true; event.target.classList.remove('is-picker-only'); $('period-label').focus(); }
  });
  $('search-scope').addEventListener('change', event => { searchScope = event.target.value; renderLimit = 100; render(); });
  $('show-completed').addEventListener('change', event => { renderLimit = 100; columnLimits.clear(); void changeSettings({ showCompleted: event.target.checked }); });
  $('day-dialog').addEventListener('close', () => $('day-tasks').replaceChildren());
  $('preview-edit').addEventListener('click', () => { $('preview-dialog').close(); const task = getTask(previewSource); if (task) editor.open(task); });
  for (const [id, method] of [['export-data', 'exportData'], ['import-data', 'importData']]) {
    $(id).addEventListener('click', async () => {
      if (transferring) return;
      transferring = true; renderSettings();
      message('settings-message', method === 'exportData' ? '正在导出…' : '请选择备份文件…');
      try {
        const response = await api[method]();
        if (response.state) { applyState(response.state); saveStatus('saved'); }
        message('settings-message', response.canceled ? '已取消' : method === 'exportData' ? '备份已导出'
          : '已导入 ' + response.result.imported + ' 条，跳过 ' + response.result.skipped + ' 条已有任务');
      } catch (error) { message('settings-message', error.message, true); }
      finally { transferring = false; renderSettings(); }
    });
  }
  $('data-folder').addEventListener('click', () => api.openDataFolder().catch(error => message('settings-message', error.message, true)));
  $('reload-button').addEventListener('click', () => location.reload());
  document.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || isComposingTarget(event.target)) return;
    const command = event.ctrlKey || event.metaKey;
    if (command && event.shiftKey && event.code === 'Space' && info.runtime === 'browser') {
      event.preventDefault(); api.toggle().catch(reportError); return;
    }
    // Let the native select close its picker before handling the sidebar shortcut.
    if (event.key === 'Escape' && CSS.supports('selector(select:open)') && document.querySelector('select:open')) return;
    if ($$('dialog[open]').length) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      if (activeDrag) cancelTaskDrag();
      else if (popovers.active) popovers.close(true);
      else if (editor.isOpen) editor.leave();
      else if (!$('search-box').hidden) { closeSearch(); $('search-toggle').focus(); }
      else api.collapse().catch(reportError);
    }
    if (command && event.key.toLowerCase() === 'n') { event.preventDefault(); focusComposer(); }
    if (command && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      const open = () => { (editor.isOpen ? editor.close() : Promise.resolve()).then(showSearch); };
      editor.isOpen ? editor.leave(open) : open();
    }
  });
  window.addEventListener('focus', checkDate);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearComposing(); else checkDate(); });
  setInterval(checkDate, 30000);
}

async function boot() {
  api = window.__TAURI__ ? await createTauriBridge() : createBrowserBridge();
  window.sideTask = api;
  api.onStateChange(next => { if (!ready) pendingState = next; else applyState(next); });
  api.onWindowChange(value => { if (!ready) pendingWindow = value; else renderWindow(value); });
  api.onAction(action => { if (!ready) earlyActions.push(action); else handleAction(action); });
  const initial = await api.getState();
  aiSettings = await api.getAiSettings().catch(() => null);
  state = pendingState ?? initial.state;
  dataSignature = JSON.stringify([state.tasks, state.categories, state.tags]);
  buildIndexes();
  view = state.settings.startupView === 'last' ? state.settings.calendarView : state.settings.startupView;
  filters.sort = state.settings.taskSort;
  applyTheme(state.settings.themePreset);
  info = initial.info;
  document.body.dataset.runtime = info.runtime;
  popovers = new Popovers(updateInteraction);
  manager = new TaxonomyManager({ api, mutate, getState: () => state, onInteraction: updateInteraction });
  editor = new TaskEditor({
    api, mutate, getState: () => state, getInfo: () => info, onInteraction: updateInteraction,
    onOpen: () => { popovers.close(); hideToast(); $('day-dialog').close(); },
    onClose: id => {
      const target = id && $('task-list').querySelector('[data-task-id="' + CSS.escape(id) + '"][data-action="edit"]');
      (target ?? $('task-title')).focus({ preventScroll: true });
    },
    manageTags: () => manager.open('tags'),
    onSaved: (response, { created }) => {
      if (created) { $('task-title').value = ''; resetComposer(); renderComposer(); updateInteraction(); if (ensureVisible(response.result)) return; highlightRow(response.result.id); }
      if (response.undoToken) completionToast(response);
      else toast(created ? '任务已添加' : '修改已保存');
    },
    onDeleted: deletionToast,
  });
  aiForm = new AiSettingsForm({ api, onChange: settings => { aiSettings = settings; summary.render(); } });
  aiForm.load(aiSettings);
  summary = new SummaryDialog({
    api, getState: () => state, getToday: () => today, getSettings: () => aiSettings, onSettings: settings => { aiSettings = settings; aiForm.settings = settings; },
    // Summaries start from the period the calendar shows.
    getViewRange: () => CALENDAR_VIEWS.includes(view) ? viewRange(view, view === 'day' ? selectedDate : anchorDate) : presetRange('week', today),
    openDialog, openSettings: () => openSettings(true), onResize: positionDialogs,
  });
  motion = new SidebarMotion(api, { getStyle: () => settingsDraft?.motionStyle ?? state.settings.motionStyle, onSettled: value => {
    if (value.expanded && pendingFocus) { pendingFocus = false; $('task-title').focus(); }
    updateInteraction();
  } });
  projection = new CalendarProjection(() => { if (ready) renderTasks(); }, text => toast(text));
  ready = true;
  bindEvents();
  renderWindow(pendingWindow ?? initial.window);
  render();
  saveStatus('saved');
  document.body.dataset.ready = 'true';
  await api.frontendReady?.();
  if (initial.warning) toast(initial.warning, null, '', 12000);
  if (!info.shortcutRegistered) toast('全局快捷键已被占用，可通过边缘把手或托盘展开。', null, '', 12000);
  earlyActions.forEach(handleAction);
}

boot().catch(error => {
  api?.frontendReady?.().catch(() => {});
  document.body.dataset.ready = 'true';
  $('fatal-error').hidden = false;
  $('fatal-message').textContent = error.message || '请重新启动侧记。';
  $('task-form').hidden = true;
  $('empty-state').hidden = true;
  $('reload-button').onclick = () => location.reload();
  saveStatus('error');
});
