import { test, expect } from '@playwright/test';
import { emptyState, createTask } from '../../src/domain.mjs';

const fixed = '2026-09-08T10:00:00+08:00';
const make = (id, extra = {}) => ({ ...createTask({ title: id, dueDate: '2026-09-08' }, '2026-09-08T00:00:00Z', 'task-' + Buffer.from(id).toString('hex')), ...extra });
async function seed(page, tasks) {
  await page.evaluate(data => localStorage.setItem('sidetask.preview.v3', JSON.stringify(data)), { ...emptyState(), tasks });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(fixed));
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
});

for (const view of ['week', 'month']) {
  test(view + ' blank cells select dates without hijacking task controls or drafts', async ({ page }) => {
    await seed(page, [make('保留任务')]);
    await page.locator('#tab-' + view).click();
    const cell = page.locator('.calendar-day[data-date="2026-09-09"]');
    await cell.click({ position: { x: 100, y: view === 'week' ? 120 : 60 } });
    await expect(cell).toHaveClass(/is-selected/);
    await expect(page.locator('#composer-date-label')).toHaveText('明天');
    await page.locator('#task-title').fill('保留草稿');
    await page.locator('.calendar-day[data-date="2026-09-10"] .calendar-date').focus();
    await page.keyboard.press('Space');
    await expect(page.locator('.calendar-day[data-date="2026-09-10"] .calendar-date')).toBeFocused();
    await expect(page.locator('#composer-date-label')).toHaveText('明天');
    await page.getByRole('checkbox', { name: '完成：保留任务', exact: true }).click();
    await expect(page.locator('.calendar-day.is-selected')).toHaveAttribute('data-date', '2026-09-10');
    await expect(page.getByRole('checkbox', { name: '重新打开：保留任务', exact: true })).toBeChecked();
    await page.getByRole('button', { name: '编辑：保留任务', exact: true }).click();
    await expect(page.locator('#task-detail')).toBeVisible();
    await expect(page.locator('.calendar-day.is-selected')).toHaveAttribute('data-date', '2026-09-10');
    await page.locator('#detail-back').click();
    await expect(page.locator('#task-title')).toHaveValue('保留草稿');
  });
}

test('mixed status is persistent and shared by calendar, agenda, search and lists', async ({ page }) => {
  await seed(page, [make('待办任务'), make('已完成任务', { completedAt: '2026-09-09T00:00:00Z' }),
    make('其他待办'), make('更多待办'), make('已完成逾期', { dueDate: '2026-09-07', completedAt: fixed }),
    make('未安排完成', { dueDate: null, completedAt: fixed })]);
  await expect(page.locator('#show-completed')).toBeChecked();
  await expect(page.locator('.task-title').last()).toHaveText('已完成任务');
  await expect(page.locator('#count-day')).toHaveText('4');
  await expect(page.locator('#handle-count')).toHaveText('3');
  await page.locator('#tab-month').click();
  await page.locator('.calendar-day[data-date="2026-09-08"] .calendar-more').click();
  await expect(page.locator('#day-tasks .task-row')).toHaveCount(4);
  await page.locator('[data-close="day-dialog"]').click();
  await page.locator('#show-completed').uncheck();
  await expect(page.locator('#count-day')).toHaveText('3');
  await page.reload();
  await expect(page.locator('#show-completed')).not.toBeChecked();
  await page.locator('#tab-day').click();
  await expect(page.locator('.is-completed')).toHaveCount(0);
  await page.locator('#search-toggle').click();
  await page.locator('#search-input').fill('已完成');
  await page.locator('#show-completed').check();
  await expect(page.locator('.task-title')).toHaveText('已完成任务');
  await page.locator('#search-close').click();
  await expect(page.locator('#show-completed')).toBeChecked();
  await page.locator('#backlog-overdue').click();
  await expect(page.locator('.task-row')).toHaveCount(0);
  await expect(page.locator('#show-completed')).toBeDisabled();
  await page.locator('#backlog-unscheduled').click();
  await expect(page.locator('.task-title')).toHaveText('未安排完成');
  await page.locator('#more-views-trigger').click();
  await page.locator('#tab-all').click();
  await expect(page.locator('.task-row')).toHaveCount(6);
  await expect(page.locator('.task-group').last().locator('h2')).toContainText('已完成');
});

test('panel opacity previews, survives animation and restores saved value on failure', async ({ page }) => {
  await page.locator('#settings-open').click();
  const slider = page.locator('#setting-panel-transparency');
  await slider.fill('60');
  await slider.dispatchEvent('change');
  await expect(page.locator('#drawer')).toHaveCSS('opacity', '0.4');
  await expect(page.locator('#settings-dialog')).toHaveCSS('opacity', '0.4');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('sidetask.preview.v3')).settings.panelOpacity)).toBe(0.4);
  await page.locator('[data-close="settings-dialog"]').click();
  for (let i = 0; i < 3; i++) {
    await page.locator('#collapse-button').click();
    await expect(page.locator('body')).toHaveAttribute('data-phase', 'collapsed');
    await page.locator('#edge-handle').click();
    await expect(page.locator('body')).toHaveAttribute('data-phase', 'expanded');
    await expect(page.locator('#drawer')).toHaveCSS('opacity', '0.4');
    await expect(page.locator('#panel')).toHaveCSS('opacity', '1');
  }
  await page.reload();
  await expect(page.locator('#drawer')).toHaveCSS('opacity', '0.4');
  await page.locator('#settings-open').click();
  await page.evaluate(() => { window.sideTask.setSettings = async () => { throw new Error('模拟保存失败'); }; });
  await slider.fill('80');
  await slider.dispatchEvent('change');
  await expect(page.locator('#settings-message')).toContainText('模拟保存失败');
  await expect(slider).toHaveValue('60');
  await expect(page.locator('#drawer')).toHaveCSS('opacity', '0.4');
});

test('appearance and placement saves preserve existing task nodes', async ({ page }) => {
  await seed(page, [make('原有任务')]);
  await page.evaluate(() => { window.savedTaskNode = document.querySelector('.task-row'); });
  await page.evaluate(() => window.sideTask.setSettings({ panelOpacity: 0.7, themePreset: 'mist' }));
  expect(await page.evaluate(() => window.savedTaskNode === document.querySelector('.task-row'))).toBe(true);
  await page.evaluate(() => window.sideTask.setSettings({ windowPlacement: { mode: 'floating', edge: 'right', anchor: 0.5, displayId: null, floatCenter: { x: 0.5, y: 0.5 } } }));
  expect(await page.evaluate(() => window.savedTaskNode === document.querySelector('.task-row'))).toBe(true);
});

test('categories and tags show on tasks right after a restart', async ({ page }) => {
  await page.evaluate(data => localStorage.setItem('sidetask.preview.v3', JSON.stringify(data)), { ...emptyState(),
    categories: [{ id: 'work', name: '工作', color: '#32654d' }], tags: [{ id: 'client', name: '客户', color: '#4676a9' }],
    tasks: [make('分类任务', { categoryId: 'work', tagIds: ['client'] })] });
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('.task-category')).toHaveText('工作');
  await expect(page.locator('.task-tag')).toHaveText('#客户');
  await page.locator('#category-filter').selectOption('work');
  await expect(page.locator('.task-row')).toHaveCount(1);
  await page.locator('#composer-category').selectOption('work');
  await page.locator('#task-title').fill('新的分类任务');
  await page.locator('#add-task').click();
  await expect(page.locator('.task-category')).toHaveText(['工作', '工作']);
});

test('detail title stays focused without overflow or residual transform across repeated opens', async ({ page }) => {
  await seed(page, [make('测试重复打开详情标题清晰度')]);
  for (let round = 0; round < 3; round++) {
    await page.getByRole('button', { name: '编辑：测试重复打开详情标题清晰度', exact: true }).click();
    await expect(page.locator('#task-detail')).toBeVisible();
    await expect(page.locator('#edit-title')).toBeFocused();
    await page.waitForTimeout(260);
    const metrics = await page.evaluate(() => {
      const title = document.getElementById('edit-title');
      const detail = document.getElementById('task-detail');
      const drawer = document.getElementById('drawer');
      const panel = document.getElementById('panel');
      return {
        overflow: title.scrollHeight - title.clientHeight,
        detailTransform: getComputedStyle(detail).transform,
        drawerTransform: getComputedStyle(drawer).transform,
        panelTransform: getComputedStyle(panel).transform,
        runningAnimations: detail.getAnimations().length,
      };
    });
    expect(metrics.overflow).toBeLessThanOrEqual(0);
    expect(metrics.detailTransform).toBe('none');
    expect(metrics.drawerTransform).toBe('none');
    expect(metrics.panelTransform).toBe('none');
    expect(metrics.runningAnimations).toBe(0);
    await page.locator('#detail-back').click();
    await expect(page.locator('#task-detail')).toBeHidden();
  }
});

test('interrupted IME composition never blocks subsequent task additions', async ({ page }) => {
  await page.evaluate(() => window.sideTask.setSettings({ autoCollapse: false }));
  await page.locator('#task-title').focus();
  await page.evaluate(() => {
    document.getElementById('task-title').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    window.dispatchEvent(new Event('blur'));
    window.dispatchEvent(new Event('focus'));
  });
  await page.locator('#task-title').fill('失焦后依然可回车添加');
  await page.locator('#task-title').press('Enter');
  await expect(page.locator('.task-title')).toHaveText('失焦后依然可回车添加');

  await page.locator('#search-toggle').click();
  await page.locator('#search-input').focus();
  await page.evaluate(() => {
    document.getElementById('search-input').dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
  });
  await page.locator('#search-close').click();
  await page.locator('#task-title').fill('点击按钮添加不受残留输入法影响');
  await page.locator('#add-task').click();
  await expect(page.locator('.task-row')).toHaveCount(2);
});

test('startup default view supports fixed views without being overwritten and last-view memory', async ({ page }) => {
  await page.locator('#settings-open').click();
  await page.locator('#setting-startup-view').selectOption('all');
  await expect(page.locator('#settings-message')).toHaveText('已保存');
  await page.locator('[data-close="settings-dialog"]').click();
  await page.locator('#tab-week').click();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'week');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('body')).toHaveAttribute('data-view', 'all');
  await expect(page.locator('body')).toHaveAttribute('data-wide', 'false');

  await page.locator('#settings-open').click();
  await page.locator('#setting-startup-view').selectOption('last');
  await expect(page.locator('#settings-message')).toHaveText('已保存');
  await page.locator('[data-close="settings-dialog"]').click();
  await page.locator('#tab-month').click();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'month');
  await page.locator('#more-views-trigger').click();
  await page.locator('#tab-all').click();
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-view', 'all');
});

test('title character counter and configurable limit work while preserving existing longer tasks', async ({ page }) => {
  await expect(page.locator('#composer-title-count')).toHaveText('0/160');
  await page.locator('#task-title').fill('测试计数');
  await expect(page.locator('#composer-title-count')).toHaveText('4/160');
  await page.locator('#task-title').press('Enter');
  await expect(page.locator('#composer-title-count')).toHaveText('0/160');

  const longTitle = '这是一个超过三十个字的已有历史任务标题需要保留完整内容不受下调上限破坏';
  await seed(page, [make('legacy-long', { title: longTitle })]);
  await page.locator('#settings-open').click();
  await page.locator('#setting-title-max').fill('30');
  await page.locator('#setting-title-max').dispatchEvent('change');
  await expect(page.locator('#settings-message')).toHaveText('已保存');
  await page.locator('[data-close="settings-dialog"]').click();
  await expect(page.locator('#composer-title-count')).toHaveText('0/30');
  await expect(page.locator('#task-title')).toHaveAttribute('maxlength', '30');

  await page.getByRole('button', { name: '编辑：' + longTitle, exact: true }).click();
  await expect(page.locator('#edit-title')).toHaveValue(longTitle);
  await expect(page.locator('#edit-title-count')).toHaveText(longTitle.length + '/30');
  await expect(page.locator('#edit-title-count')).toHaveClass(/is-over/);
  await page.locator('#notes-section > summary').click();
  await page.locator('#edit-notes').fill('只改备注允许保存');
  await page.locator('#save-edit').click();
  await expect(page.locator('#task-detail')).toBeHidden();
});

test('press-and-hold drag button reorders within a group, switches to manual sort and persists', async ({ page }) => {
  await seed(page, [
    make('重要任务', { priority: 'high', createdAt: '2026-09-08T00:00:00Z' }),
    make('普通任务一', { createdAt: '2026-09-08T00:01:00Z' }),
    make('普通任务二', { createdAt: '2026-09-08T00:02:00Z' }),
    make('明天任务', { dueDate: '2026-09-09', createdAt: '2026-09-08T00:03:00Z' }),
  ]);
  await page.locator('#more-views-trigger').click();
  await page.locator('#tab-all').click();
  await expect(page.locator('#task-list .task-title')).toHaveText(['重要任务', '普通任务一', '普通任务二', '明天任务']);

  const handle = page.getByRole('button', { name: '按住拖动排序：普通任务二', exact: true });
  const firstRow = page.locator('.task-row').filter({ hasText: '重要任务' });
  const handleBox = await handle.boundingBox();
  const firstBox = await firstRow.boundingBox();
  await page.mouse.move(handleBox.x + handleBox.width / 2, handleBox.y + handleBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(handleBox.x + handleBox.width / 2, firstBox.y + 8, { steps: 10 });
  await page.mouse.up();

  await expect(page.locator('#sort-select')).toHaveValue('manual');
  await expect(page.locator('#task-list .task-title')).toHaveText(['普通任务二', '重要任务', '普通任务一', '明天任务']);
  await page.reload();
  await expect(page.locator('#sort-select')).toHaveValue('manual');
  await expect(page.locator('#task-list .task-title')).toHaveText(['普通任务二', '重要任务', '普通任务一', '明天任务']);
  // Dragging down to the bottom of the same group stays within today's group.
  const topHandle = page.getByRole('button', { name: '按住拖动排序：普通任务二', exact: true });
  const thirdRow = page.locator('.task-row').filter({ hasText: '普通任务一' });
  const topBox = await topHandle.boundingBox();
  const thirdBox = await thirdRow.boundingBox();
  await page.mouse.move(topBox.x + topBox.width / 2, topBox.y + topBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(topBox.x + topBox.width / 2, thirdBox.y + thirdBox.height - 6, { steps: 10 });
  await page.mouse.up();
  await expect(page.locator('#task-list .task-title')).toHaveText(['重要任务', '普通任务一', '普通任务二', '明天任务']);
  // Switching to week calendar respects manual sort order.
  await page.locator('#tab-week').click();
  await expect(page.locator('.calendar-day[data-date="2026-09-08"] .calendar-task-title')).toHaveText(['重要任务', '普通任务一', '普通任务二']);
});

test('all tasks view can filter completed items to current month while completed view and global search keep all history', async ({ page }) => {
  await seed(page, [
    make('进行中任务'),
    make('上月已完成', { dueDate: '2026-08-20', completedAt: '2026-08-25T10:00:00+08:00' }),
    make('本月已完成', { dueDate: '2026-09-01', completedAt: '2026-09-03T10:00:00+08:00' }),
  ]);
  await page.locator('#more-views-trigger').click();
  await page.locator('#tab-all').click();
  await expect(page.locator('.task-row')).toHaveCount(3);
  await expect(page.locator('#count-all')).toHaveText('3');

  await page.locator('#settings-open').click();
  await page.locator('#setting-all-completed-scope').selectOption('month');
  await expect(page.locator('#settings-message')).toHaveText('已保存');
  await page.locator('[data-close="settings-dialog"]').click();

  await expect(page.locator('#task-list .task-title')).toHaveText(['进行中任务', '本月已完成']);
  await expect(page.locator('.task-group').last().locator('h2')).toContainText('本月已完成');
  await expect(page.locator('#count-all')).toHaveText('2');

  await page.locator('#more-views-trigger').click();
  await page.locator('#tab-completed').click();
  await expect(page.locator('#task-list .task-title')).toHaveText(['本月已完成', '上月已完成']);

  await page.locator('#search-toggle').click();
  await page.locator('#search-scope').selectOption('all');
  await page.locator('#search-input').fill('上月已完成');
  await expect(page.locator('#task-list .task-title')).toHaveText(['上月已完成']);
});
