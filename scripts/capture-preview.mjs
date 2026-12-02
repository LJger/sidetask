import http from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { expect } from '@playwright/test';
import { emptyState, createTask } from '../src/domain.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
};

async function startPreviewIfNeeded(baseUrl) {
  try {
    const res = await fetch(baseUrl, { method: 'HEAD' });
    if (res.ok || res.status === 302) return { url: baseUrl, close: async () => {} };
  } catch { /* Start an in-process preview server when none is running. */ }

  const server = http.createServer(async (request, response) => {
    try {
      if (!['GET', 'HEAD'].includes(request.method)) { response.writeHead(405).end(); return; }
      const pathname = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
      if (pathname === '/') { response.writeHead(302, { Location: '/src/index.html' }).end(); return; }
      const file = path.resolve(root, `.${pathname}`);
      const relative = path.relative(root, file);
      if (relative.startsWith('..') || path.isAbsolute(relative) || !['src', 'assets'].includes(relative.split(path.sep)[0])) {
        response.writeHead(403).end('Forbidden');
        return;
      }
      if (!(await stat(file)).isFile()) throw new Error('Not a file');
      response.writeHead(200, {
        'Content-Type': mimeTypes[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      if (request.method === 'HEAD') response.end();
      else createReadStream(file).on('error', () => response.destroy()).pipe(response);
    } catch {
      if (!response.headersSent) response.writeHead(404);
      response.end('Not found');
    }
  });

  await new Promise((resolve, reject) => {
    const onError = error => {
      if (error.code === 'EADDRINUSE') server.listen(0, '127.0.0.1', resolve);
      else reject(error);
    };
    server.once('error', onError);
    server.listen(4173, '127.0.0.1', () => {
      server.off('error', onError);
      resolve();
    });
  });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

const make = (id, title, extra = {}) => ({
  ...createTask({ title, dueDate: '2026-09-08' }, '2026-09-08T01:00:00Z', id),
  ...extra,
});

const state = {
  ...emptyState(),
  settings: {
    ...emptyState().settings,
    autoCollapse: false,
  },
  categories: [
    { id: 'work', name: '工作', color: '#32654d' },
    { id: 'life', name: '生活', color: '#b9784a' },
    { id: 'study', name: '学习', color: '#4676a9' },
  ],
  tags: [
    { id: 'project', name: '新项目', color: '#32654d' },
    { id: 'writing', name: '写作', color: '#8262ad' },
  ],
  tasks: [
    make('ideas', '整理新项目的灵感与参考', {
      categoryId: 'work',
      priority: 'high',
      tagIds: ['project'],
      notes: '整理参考资料，确定下一步的方向。',
      subtasks: [
        { id: 's1', title: '收集参考', completed: true },
        { id: 's2', title: '整理方向', completed: false },
        { id: 's3', title: '补充草图', completed: false },
      ],
    }),
    make('team', '和团队确认本周的交付计划', {
      categoryId: 'work',
      dueTime: '14:30',
      reminder: { offsetMinutes: 15 },
    }),
    make('book', '读完《设计心理学》第二章', { categoryId: 'study' }),
    make('plants', '给家里的绿植浇水', { categoryId: 'life', dueDate: '2026-09-07' }),
    make('daily', '写下今天的三点收获', {
      categoryId: 'study',
      tagIds: ['writing'],
      recurrence: { frequency: 'daily', anchorDate: '2026-09-08', until: null },
      seriesId: 'daily',
    }),
    make('walk', '傍晚出门走走，买一束花', { categoryId: 'life', dueTime: '18:00' }),
    make('talk', '准备产品分享', { categoryId: 'work', dueDate: '2026-09-10', dueTime: '15:00' }),
    make('weekend', '和朋友一起去看展', { categoryId: 'life', dueDate: '2026-09-12', dueTime: '10:00' }),
    make('review', '整理本月的阅读笔记', { categoryId: 'study', dueDate: '2026-09-25' }),
    make('desk', '整理书桌', { categoryId: 'life', completedAt: '2026-09-08T01:30:00Z' }),
    make('audit', '完成新版侧栏交互走查', {
      categoryId: 'work',
      tagIds: ['project'],
      dueDate: '2026-09-07',
      completedAt: '2026-09-07T08:40:00Z',
    }),
  ],
};

const demoSummaryMarkdown = [
  '### 本周进展',
  '- **已完成（2 项）**：完成新版侧栏交互走查（工作 · #新项目），并整理好书桌。',
  '- **重点推进**：**整理新项目的灵感与参考**（重要）已完成「收集参考」1/3，接下来推进「整理方向」与「补充草图」。',
  '',
  '### 待办与建议',
  '- **今日重点**：14:30 和团队确认交付计划（提前 15 分钟提醒）；读完《设计心理学》第二章；写下三点收获。',
  '- **逾期提醒**：优先处理 `给家里的绿植浇水`（9/7），周四准备分享。',
].join('\n');

const sseBody = demoSummaryMarkdown
  .split('\n')
  .map(line => 'data: ' + JSON.stringify({ choices: [{ delta: { content: line + '\n' } }] }) + '\n\n')
  .join('') + 'data: [DONE]\n\n';

const blurActive = page => page.evaluate(() => {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
});

const settleUi = async page => {
  await blurActive(page);
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
};

await mkdir(path.join(root, 'docs', 'themes'), { recursive: true });
const preview = await startPreviewIfNeeded('http://127.0.0.1:4173');
const browser = await chromium.launch({ headless: true });

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 960 },
    deviceScaleFactor: 2,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    reducedMotion: 'reduce',
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  const mockBase = `${preview.url}/v1`;
  await page.route(`${mockBase}/chat/completions`, route => route.fulfill({
    status: 200,
    contentType: 'text/event-stream; charset=utf-8',
    body: sseBody,
  }));

  await page.clock.setFixedTime(new Date('2026-09-08T10:00:00+08:00'));
  await page.goto(preview.url);
  await page.evaluate(([data, ai]) => {
    localStorage.setItem('sidetask.preview.v3', JSON.stringify(data));
    localStorage.setItem('sidetask.preview.ai', JSON.stringify(ai));
  }, [state, { baseUrl: mockBase, model: 'deepseek-chat', apiKey: 'sk-demo-00001234', format: '' }]);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');

  // Make the preview backdrop transparent via CSSOM (respecting strict CSP).
  await page.evaluate(() => document.body.style.setProperty('background', 'transparent', 'important'));

  // 1. Capture all four themes across Day / Week / Month views and collapsed handles.
  for (const theme of ['pine', 'mist', 'sand', 'graphite']) {
    await page.locator('#settings-open').click();
    await page.locator(`[data-theme-choice="${theme}"]`).click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('sidetask.preview.v3')).settings.themePreset)).toBe(theme);
    await page.locator('[data-close="settings-dialog"]').click();

    for (const view of ['day', 'week', 'month']) {
      await page.locator(`#tab-${view}`).click();
      await expect(page.locator('#shell')).toHaveCSS('width', view === 'day' ? '420px' : '1120px');
      await expect(page.locator('#projection-status')).toHaveText('');
      await settleUi(page);
      await page.locator('#shell').screenshot({
        path: path.join(root, 'docs', 'themes', `${theme}-${view}.png`),
        animations: 'disabled',
        omitBackground: true,
      });
      if (theme === 'pine') {
        await page.locator('#shell').screenshot({
          path: path.join(root, 'docs', `${view === 'day' ? 'preview' : view}.png`),
          animations: 'disabled',
          omitBackground: true,
        });
      }
    }

    // Collapsed 40x40 numeric handle for each theme (at full opacity for crisp docs display).
    await page.locator('#tab-day').click();
    await expect(page.locator('#shell')).toHaveCSS('width', '420px');
    await page.locator('#collapse-button').click();
    await expect(page.locator('body')).toHaveAttribute('data-phase', 'collapsed');
    await page.locator('#edge-handle').hover();
    await settleUi(page);
    await page.locator('#edge-handle').screenshot({
      path: path.join(root, 'docs', `handle-${theme}.png`),
      animations: 'disabled',
      omitBackground: true,
    });
    await page.locator('#edge-handle').click();
    await expect(page.locator('body')).toHaveAttribute('data-phase', 'expanded');
  }

  // Restore Pine theme for detail, taxonomy, settings and AI summary screenshots.
  await page.locator('#settings-open').click();
  await page.locator('[data-theme-choice="pine"]').click();
  await page.locator('[data-close="settings-dialog"]').click();

  // 2. Task details in Day view.
  await page.locator('#tab-day').click();
  await expect(page.locator('#shell')).toHaveCSS('width', '420px');
  await page.getByRole('button', { name: '编辑：整理新项目的灵感与参考', exact: true }).click();
  await expect(page.locator('#task-detail')).toBeVisible();
  await settleUi(page);
  await page.locator('#shell').screenshot({
    path: path.join(root, 'docs', 'details.png'),
    animations: 'disabled',
    omitBackground: true,
  });
  await page.locator('#detail-back').click();

  const centerDialogInPanel = (id, maxHeight = null) => page.evaluate(([dialogId, maxH]) => {
    const dialog = document.getElementById(dialogId);
    const panelBounds = document.getElementById('panel').getBoundingClientRect();
    if (maxH) dialog.style.maxHeight = maxH + 'px';
    dialog.scrollTop = 0;
    dialog.style.transform = 'none';
    const box = dialog.getBoundingClientRect();
    dialog.style.left = Math.round(panelBounds.x + (panelBounds.width - box.width) / 2) + 'px';
    dialog.style.top = Math.round(panelBounds.y + (panelBounds.height - box.height) / 2) + 'px';
  }, [id, maxHeight]);

  // 3. Categories & tags dialog over Day view (aligned cleanly inside panel).
  await page.locator('#taxonomy-open').click();
  await expect(page.locator('#taxonomy-dialog')).toBeVisible();
  await centerDialogInPanel('taxonomy-dialog');
  await settleUi(page);
  await page.locator('#panel').screenshot({
    path: path.join(root, 'docs', 'categories.png'),
    animations: 'disabled',
    omitBackground: true,
  });
  await page.locator('[data-close="taxonomy-dialog"]').click();

  // 4. Redesigned Settings dialog over Day view (with default autoCollapse enabled and native 850-height fit).
  await page.locator('#settings-open').click();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await page.locator('#setting-collapse').check();
  await expect(page.locator('#settings-message')).toHaveText('已保存');
  await centerDialogInPanel('settings-dialog', 808);
  await settleUi(page);
  await page.locator('#panel').screenshot({
    path: path.join(root, 'docs', 'settings.png'),
    animations: 'disabled',
    omitBackground: true,
  });
  await page.locator('#setting-collapse').uncheck();
  await page.locator('[data-close="settings-dialog"]').click();

  // 5. AI Summary dialog over Week view with generated Markdown summary.
  await page.locator('#tab-week').click();
  await expect(page.locator('#shell')).toHaveCSS('width', '1120px');
  await expect(page.locator('#projection-status')).toHaveText('');
  await page.locator('#summary-open').click();
  await expect(page.locator('#summary-dialog')).toBeVisible();
  await page.locator('#summary-run').click();
  await expect(page.locator('#summary-footer')).toBeVisible();
  await expect(page.locator('#summary-output')).toContainText('本周进展');
  await settleUi(page);
  // Capture the AI summary dialog over the blurred Week view panel.
  await page.locator('#panel').screenshot({
    path: path.join(root, 'docs', 'ai-summary.png'),
    animations: 'disabled',
    omitBackground: true,
  });
  await page.locator('[data-close="summary-dialog"]').click();

  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Captured 1.5.0 screenshots: 4 themes (day/week/month + handle), details, categories, settings, and AI summary.');
} finally {
  await browser.close();
  await preview.close();
}
