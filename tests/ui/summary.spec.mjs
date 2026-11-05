import { test, expect } from '@playwright/test';
import { emptyState, createTask } from '../../src/domain.mjs';

const fixed = '2026-09-10T10:00:00+08:00';
// Same origin as the preview, so the page CSP allows it; page.route answers.
const base = 'http://127.0.0.1:4173/mock-ai/v1';
const endpoint = base + '/chat/completions';
const settings = { baseUrl: base, model: 'test-model', apiKey: 'sk-test-123456789' };
const make = (title, extra = {}) => ({ ...createTask({ title, dueDate: '2026-09-10' }, '2026-09-01T00:00:00Z', 'task-' + Buffer.from(title).toString('hex')), ...extra });
const tasks = [
  make('整理周报', { dueDate: '2026-09-08', completedAt: '2026-09-08T03:00:00Z' }),
  make('修复登录问题', { dueDate: '2026-09-09' }),
  make('准备评审材料', { dueDate: '2026-09-11', notes: '只在勾选备注时发送' }),
];
const sse = parts => parts.map(part => 'data: ' + JSON.stringify(part) + '\n\n').join('') + 'data: [DONE]\n\n';
const delta = content => ({ choices: [{ delta: { content } }] });

async function seed(page, { ai } = {}) {
  await page.evaluate(([data, saved]) => {
    localStorage.setItem('sidetask.preview.v3', JSON.stringify(data));
    if (saved) localStorage.setItem('sidetask.preview.ai', JSON.stringify(saved));
  }, [{ ...emptyState(), tasks }, ai ?? null]);
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
}

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date(fixed));
  await page.goto('/');
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
});

test('an unconfigured summary points to the AI settings', async ({ page }) => {
  await seed(page);
  await page.locator('#summary-open').click();
  await expect(page.locator('#summary-dialog')).toBeVisible();
  await expect(page.locator('#summary-setup')).toBeVisible();
  await expect(page.locator('#summary-run')).toBeDisabled();
  await expect(page.locator('#summary-privacy')).toBeHidden();
  await page.locator('#summary-settings').click();
  await expect(page.locator('#summary-dialog')).toBeHidden();
  await expect(page.locator('#settings-dialog')).toBeVisible();
  await expect(page.locator('#ai-base-url')).toBeFocused();
});

test('settings save the endpoint, model and key without showing the key again', async ({ page }) => {
  await seed(page);
  await page.locator('#settings-open').click();
  await expect(page.locator('#ai-key-status')).toHaveText('未设置');
  await page.locator('#ai-base-url').fill('ftp://example.com');
  await page.locator('#ai-model').fill('test-model');
  await page.locator('#ai-save').click();
  await expect(page.locator('#ai-message')).toHaveText('接口地址需以 http:// 或 https:// 开头。');
  await expect(page.locator('#ai-message')).toHaveClass(/is-error/);
  await page.locator('#ai-base-url').fill(base + '/');
  await page.locator('#ai-key').fill(settings.apiKey);
  await page.locator('#ai-save').click();
  await expect(page.locator('#ai-message')).toHaveText('已保存');
  await expect(page.locator('#ai-base-url')).toHaveValue(base);
  await expect(page.locator('#ai-key')).toHaveValue('');
  await expect(page.locator('#ai-key-status')).toHaveText('已保存 …6789');
  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.locator('#settings-open').click();
  await expect(page.locator('#ai-base-url')).toHaveValue(base);
  await expect(page.locator('#ai-model')).toHaveValue('test-model');
  await expect(page.locator('#ai-key')).toHaveValue('');
  await expect(page.locator('#ai-key')).toHaveAttribute('placeholder', '留空则保留已保存的 Key');
  // A blank key field keeps the saved key; clearing removes it.
  await page.locator('#ai-model').fill('other-model');
  await page.locator('#ai-save').click();
  await expect(page.locator('#ai-key-status')).toHaveText('已保存 …6789');
  await page.locator('#ai-key-clear').click();
  await expect(page.locator('#ai-message')).toHaveText('已清除 API Key');
  await expect(page.locator('#ai-key-status')).toHaveText('未设置');
  await expect(page.locator('#ai-key-clear')).toBeHidden();
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('sidetask.preview.ai')))).toEqual({ baseUrl: base, model: 'other-model', apiKey: null, format: '' });
});

test('ranges follow presets and custom dates, and invalid ranges cannot run', async ({ page }) => {
  await seed(page, { ai: settings });
  await page.locator('#summary-open').click();
  await expect(page.locator('#summary-start')).toHaveValue('2026-09-10');
  await expect(page.locator('#summary-end')).toHaveValue('2026-09-10');
  await expect(page.locator('[data-range="today"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#summary-scope')).toHaveText('这段时间没有任务记录');
  await expect(page.locator('#summary-run')).toBeDisabled();
  await page.locator('[data-range="week"]').click();
  await expect(page.locator('#summary-start')).toHaveValue('2026-09-07');
  await expect(page.locator('#summary-end')).toHaveValue('2026-09-13');
  await expect(page.locator('[data-range="week"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#summary-scope')).toHaveText('范围内 3 项：完成 1 · 未完成 2（逾期 1）');
  await expect(page.locator('#summary-run')).toBeEnabled();
  await expect(page.locator('#summary-privacy')).toContainText('127.0.0.1:4173');
  await page.locator('[data-range="last-month"]').click();
  await expect(page.locator('#summary-start')).toHaveValue('2026-08-01');
  await expect(page.locator('#summary-end')).toHaveValue('2026-08-31');
  await page.locator('#summary-start').fill('2026-09-12');
  await page.locator('#summary-end').fill('2026-09-08');
  await page.locator('#summary-end').dispatchEvent('change');
  await expect(page.locator('#summary-scope')).toHaveText('开始日期不能晚于结束日期。');
  await expect(page.locator('#summary-run')).toBeDisabled();
  await expect(page.locator('#summary-presets [aria-pressed="true"]')).toHaveCount(0);
  await page.locator('[data-close="summary-dialog"]').click();
  // An unfinished choice is replaced by the calendar's period next time.
  await page.locator('#tab-month').click();
  await page.locator('#summary-open').click();
  await expect(page.locator('#summary-start')).toHaveValue('2026-09-01');
  await expect(page.locator('#summary-end')).toHaveValue('2026-09-30');
  await expect(page.locator('[data-range="month"]')).toHaveAttribute('aria-pressed', 'true');
});

test('a summary streams from the endpoint, renders Markdown and copies', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await seed(page, { ai: settings });
  let sent;
  await page.route(endpoint, route => {
    sent = route.request();
    return route.fulfill({ status: 200, contentType: 'text/event-stream',
      body: sse([{ choices: [{ delta: { reasoning_content: '思考' } }] }, delta('## 本周概况\n'), delta('- 完成 **整理周报**\n'), delta('- 跟进<b>修复登录问题</b>')]) });
  });
  await page.locator('#summary-open').click();
  await page.locator('[data-range="week"]').click();
  await page.locator('#summary-run').click();
  await expect(page.locator('#summary-output h3')).toHaveText('本周概况');
  await expect(page.locator('#summary-output .md-item')).toHaveCount(2);
  await expect(page.locator('#summary-output .md-item strong')).toHaveText('整理周报');
  // Model text is never parsed as HTML.
  await expect(page.locator('#summary-output b')).toHaveCount(0);
  await expect(page.locator('#summary-output .md-item').nth(1)).toContainText('跟进<b>修复登录问题</b>');
  await expect(page.locator('#summary-meta')).toHaveText('9月7日 – 9月13日 · test-model');
  await expect(page.locator('#summary-run-label')).toHaveText('重新生成');
  await expect(page.locator('#summary-message')).toHaveText('');

  expect(sent.method()).toBe('POST');
  const headers = sent.headers();
  expect(headers.authorization).toBe('Bearer ' + settings.apiKey);
  expect(headers['content-type']).toBe('application/json');
  const body = sent.postDataJSON();
  expect(body).toMatchObject({ model: 'test-model', stream: true });
  expect(body.messages.map(item => item.role)).toEqual(['system', 'user']);
  const prompt = body.messages[1].content;
  for (const text of ['2026-09-07', '2026-09-13', '## 期间完成（1 项）', '整理周报', '修复登录问题', '已逾期 1 天', '准备评审材料']) expect(prompt).toContain(text);
  expect(prompt).not.toContain('只在勾选备注时发送');

  await page.locator('#summary-copy').click();
  await expect(page.locator('#summary-message')).toHaveText('已复制到剪贴板');
  // The Windows clipboard hands text back with CRLF line endings.
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe('## 本周概况\n- 完成 **整理周报**\n- 跟进<b>修复登录问题</b>');

  // A finished summary keeps its range when the dialog is reopened.
  await page.locator('[data-close="summary-dialog"]').click();
  await page.locator('#summary-open').click();
  await expect(page.locator('#summary-start')).toHaveValue('2026-09-07');
  await expect(page.locator('#summary-output h3')).toHaveText('本周概况');

  await page.locator('#summary-notes').check();
  await expect(page.locator('#summary-privacy')).toContainText('子任务和备注');
  await page.locator('#summary-run').click();
  await expect(page.locator('#summary-run-label')).toHaveText('重新生成');
  expect(sent.postDataJSON().messages[1].content).toContain('备注：只在勾选备注时发送');
});

test('endpoint errors are explained and stopping keeps partial text', async ({ page }) => {
  await seed(page, { ai: settings });
  await page.route(endpoint, route => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { message: 'Incorrect API key provided' } }) }));
  await page.locator('#summary-open').click();
  await page.locator('[data-range="week"]').click();
  await page.locator('#summary-run').click();
  await expect(page.locator('#summary-message')).toHaveText('API Key 无效或没有访问权限（401）：Incorrect API key provided');
  await expect(page.locator('#summary-message')).toHaveClass(/is-error/);
  await expect(page.locator('#summary-output')).toBeHidden();
  await expect(page.locator('#summary-run-label')).toHaveText('生成总结');

  // A stream that sends one piece and then waits until it is stopped.
  await page.unroute(endpoint);
  await page.evaluate(([url, first]) => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      if (String(input) !== url) return original(input, init);
      const encoder = new TextEncoder();
      const body = new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode(first));
        init.signal.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')));
      } });
      return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
    };
  }, [endpoint, 'data: ' + JSON.stringify(delta('已经写了一半')) + '\n\n']);
  await page.locator('#summary-run').click();
  await expect(page.locator('#summary-run-label')).toHaveText('停止生成');
  await expect(page.locator('#summary-output')).toHaveText('已经写了一半');
  await expect(page.locator('[data-range="today"]')).toBeDisabled();
  await page.locator('#summary-run').click();
  await expect(page.locator('#summary-message')).toHaveText('已停止生成。');
  await expect(page.locator('#summary-message')).not.toHaveClass(/is-error/);
  await expect(page.locator('#summary-output')).toHaveText('已经写了一半');
  await expect(page.locator('#summary-meta')).toHaveText('9月7日 – 9月13日 · test-model · 未完成');
  await expect(page.locator('#summary-run-label')).toHaveText('重新生成');
  await expect(page.locator('[data-range="today"]')).toBeEnabled();
});

test('the output format defaults to the work report, saves edits and restores the default', async ({ page }) => {
  await seed(page, { ai: settings });
  await page.route(endpoint, route => route.fulfill({ status: 200, contentType: 'text/event-stream', body: sse([delta('1、项目执行：完成整理周报')]) }));
  const stored = async () => JSON.parse(await page.evaluate(() => localStorage.getItem('sidetask.preview.ai'))).format;
  await page.locator('#summary-open').click();
  await page.locator('[data-range="week"]').click();
  await expect(page.locator('#summary-format-state')).toHaveText('默认');
  await page.locator('#summary-format-section summary').click();
  await expect(page.locator('#summary-format')).toHaveValue(/^1、项目执行：按参与项目总结上月工作内容及成果，例：\n（1）开源情报：系统开发/);
  await expect(page.locator('#summary-format-reset')).toBeDisabled();
  let [request] = await Promise.all([page.waitForRequest(endpoint), page.locator('#summary-run').click()]);
  let system = request.postDataJSON().messages[0].content;
  expect(system).toContain('输出格式：\n1、项目执行：按参与项目总结上月工作内容及成果');
  expect(system).toContain('4、日常科研：总结自身上月的科研工作，例：阅读XX篇论文，并完成XXX实验复现。');
  await expect(page.locator('#summary-output')).toHaveText('1、项目执行：完成整理周报');

  await page.locator('#summary-format').fill('## 本周完成\n## 下周计划');
  await expect(page.locator('#summary-format-state')).toHaveText('已自定义');
  await expect(page.locator('#summary-format-message')).toHaveText('已保存');
  expect(await stored()).toBe('## 本周完成\n## 下周计划');
  [request] = await Promise.all([page.waitForRequest(endpoint), page.locator('#summary-run').click()]);
  system = request.postDataJSON().messages[0].content;
  expect(system.endsWith('输出格式：\n## 本周完成\n## 下周计划')).toBe(true);
  expect(system).not.toContain('开源情报');

  await page.reload();
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true');
  await page.locator('#summary-open').click();
  await expect(page.locator('#summary-format-state')).toHaveText('已自定义');
  await expect(page.locator('#summary-format')).toHaveValue('## 本周完成\n## 下周计划');
  await page.locator('#summary-format-section summary').click();
  await page.locator('#summary-format-reset').click();
  await expect(page.locator('#summary-format-state')).toHaveText('默认');
  await expect(page.locator('#summary-format')).toHaveValue(/^1、项目执行/);
  await expect(page.locator('#summary-format-message')).toHaveText('已保存');
  expect(await stored()).toBe('');
});
