// The AI summary dialog and the AI section of the settings dialog.
import { $, $$, el, button, message, toast } from './ui.mjs';
import { CANCELLED } from './ai.mjs';
import { DEFAULT_SUMMARY_FORMAT, RANGE_PRESETS, checkRange, collectSummary, describeRange, matchingPreset, parseInline, parseMarkdown, presetRange, summaryRequest } from './summary.mjs';

function inline(text) {
  const nodes = [];
  text.split('\n').forEach((line, index) => {
    if (index) nodes.push(el('br'));
    for (const run of parseInline(line)) nodes.push(run.code ? el('code', '', run.text) : run.strong ? el('strong', '', run.text) : document.createTextNode(run.text));
  });
  return nodes;
}

/** Renders model Markdown as plain DOM; nothing is parsed as HTML. */
export function renderMarkdown(container, text) {
  container.replaceChildren(...parseMarkdown(text).map(block => {
    if (block.type === 'rule') return el('hr');
    if (block.type === 'code') return el('pre', '', block.text);
    if (block.type === 'item') {
      const item = el('div', 'md-item depth-' + block.depth);
      const body = el('span');
      body.append(...inline(block.text));
      item.append(el('span', 'md-marker', block.marker), body);
      return item;
    }
    const node = el(block.type === 'heading' ? (block.level <= 2 ? 'h3' : 'h4') : block.type === 'quote' ? 'blockquote' : 'p');
    node.append(...inline(block.type === 'heading' ? block.text : block.lines.join('\n')));
    return node;
  }));
}

export class SummaryDialog {
  constructor({ api, getState, getToday, getViewRange, getSettings, onSettings, openDialog, openSettings, onResize }) {
    Object.assign(this, { api, getState, getToday, getViewRange, getSettings, onSettings, openDialog, openSettings });
    this.sequence = Date.now();
    this.job = null;
    this.result = null;
    this.frame = 0;
    this.formatTimer = 0;
    this.formatDirty = false;
    for (const [key, label] of Object.entries(RANGE_PRESETS)) {
      const choice = button(label, '', () => this.setRange(presetRange(key, this.getToday())));
      choice.dataset.range = key;
      $('summary-presets').append(choice);
    }
    for (const id of ['summary-start', 'summary-end', 'summary-notes']) $(id).addEventListener('change', () => { message('summary-message'); this.render(); });
    $('summary-run').addEventListener('click', () => { if (this.job) this.stop(); else void this.run(); });
    $('summary-copy').addEventListener('click', () => { void this.copy(); });
    $('summary-settings').addEventListener('click', () => { $('summary-dialog').close(); this.openSettings(); });
    // Format edits save shortly after typing stops, and at once on leaving.
    $('summary-format').addEventListener('input', () => {
      this.formatDirty = true;
      clearTimeout(this.formatTimer);
      this.formatTimer = setTimeout(() => { void this.saveFormat(); }, 600);
      message('summary-format-message');
      this.renderFormat();
    });
    $('summary-format').addEventListener('change', () => { void this.saveFormat(); });
    $('summary-format-reset').addEventListener('click', () => {
      $('summary-format').value = DEFAULT_SUMMARY_FORMAT;
      this.formatDirty = true;
      void this.saveFormat();
      this.renderFormat();
    });
    $('summary-dialog').addEventListener('close', () => { void this.saveFormat(); });
    api.onSummaryDelta(delta => this.receive(delta));
    // A growing result keeps the dialog centred over the panel.
    new ResizeObserver(() => { if ($('summary-dialog').open) onResize(); }).observe($('summary-dialog'));
  }

  get open() { return $('summary-dialog').open; }

  show() {
    // A finished or running summary keeps its range; otherwise start from
    // what the calendar shows.
    if (!this.job && !this.result) this.setRange(this.getViewRange());
    if (!this.formatDirty) $('summary-format').value = this.getSettings()?.format || DEFAULT_SUMMARY_FORMAT;
    message('summary-format-message');
    this.openDialog('summary-dialog');
    this.render();
  }

  /** The format to use; the built-in one is stored as empty. */
  format() {
    const text = $('summary-format').value.trim();
    return text === DEFAULT_SUMMARY_FORMAT ? '' : text;
  }

  async saveFormat() {
    clearTimeout(this.formatTimer);
    if (!this.formatDirty) return;
    this.formatDirty = false;
    const format = this.format();
    if (format === (this.getSettings()?.format ?? '')) return;
    try {
      this.onSettings(await this.api.setAiSettings({ format }));
      message('summary-format-message', '已保存');
    } catch (error) {
      this.formatDirty = true;
      message('summary-format-message', error.message || '保存失败，请重试。', true);
    }
  }

  renderFormat() {
    $('summary-format-state').textContent = this.format() ? '已自定义' : '默认';
    $('summary-format-reset').disabled = Boolean(this.job) || !this.format();
  }

  range() { return { start: $('summary-start').value, end: $('summary-end').value }; }

  setRange(range) {
    $('summary-start').value = range.start;
    $('summary-end').value = range.end;
    message('summary-message');
    this.render();
  }

  render() {
    const settings = this.getSettings();
    const configured = Boolean(settings?.baseUrl && settings?.model);
    const today = this.getToday(), range = this.range(), running = Boolean(this.job);
    const preset = matchingPreset(range, today);
    $$('#summary-presets [data-range]').forEach(choice => {
      choice.setAttribute('aria-pressed', String(choice.dataset.range === preset));
      choice.disabled = running;
    });
    for (const id of ['summary-start', 'summary-end', 'summary-notes', 'summary-format']) $(id).disabled = running;
    this.renderFormat();
    let scope, invalid = false, empty = false;
    try {
      checkRange(range);
      const groups = collectSummary(this.getState().tasks, range, today);
      const total = groups.done.length + groups.open.length + groups.elsewhere.length;
      empty = total === 0;
      scope = empty ? '这段时间没有任务记录' : '范围内 ' + total + ' 项：完成 ' + groups.done.length + ' · 未完成 ' + groups.open.length
        + (groups.overdue ? '（逾期 ' + groups.overdue + '）' : '') + (groups.elsewhere.length ? ' · 期间外完成 ' + groups.elsewhere.length : '');
    } catch (error) { scope = error.message; invalid = true; }
    $('summary-scope').textContent = scope;
    $('summary-scope').classList.toggle('is-error', invalid);
    $('summary-setup').hidden = configured;
    $('summary-run').disabled = !running && (!configured || invalid || empty);
    $('summary-run').classList.toggle('is-running', running);
    $('summary-run').querySelector('use').setAttribute('href', running ? '#i-stop' : '#i-sparkle');
    $('summary-run-label').textContent = running ? '停止生成' : this.result ? '重新生成' : '生成总结';
    let host = '';
    try { host = new URL(settings.baseUrl).host; } catch { /* Not configured yet. */ }
    $('summary-privacy').hidden = !configured;
    $('summary-privacy').textContent = '生成时会把所选范围内任务的名称、日期、分类、标签、子任务' + ($('summary-notes').checked ? '和备注' : '') + '发送到 ' + host + '。';
    $('summary-footer').hidden = running || !this.result;
    if (this.result) {
      $('summary-meta').textContent = describeRange(this.result.range, today) + (this.result.model ? ' · ' + this.result.model : '') + (this.result.partial ? ' · 未完成' : '');
    }
    this.renderOutput();
  }

  renderOutput() {
    const output = $('summary-output');
    const visible = Boolean(this.job || this.result);
    output.hidden = !visible;
    $('summary-dialog').classList.toggle('has-output', visible);
    output.setAttribute('aria-busy', String(Boolean(this.job)));
    if (!visible) { output.replaceChildren(); return; }
    // Follow the newest text unless the reader has scrolled up.
    const follow = output.scrollHeight - output.scrollTop - output.clientHeight < 32;
    const text = this.job ? this.job.text : this.result.text;
    if (this.job && !text.trim()) output.replaceChildren(el('p', 'summary-waiting', this.job.thinking ? '模型正在思考…' : '正在生成…'));
    else renderMarkdown(output, text);
    if (this.job && follow) output.scrollTop = output.scrollHeight;
  }

  async run() {
    const range = this.range();
    let request;
    try { request = summaryRequest(this.getState(), range, { today: this.getToday(), includeNotes: $('summary-notes').checked, format: this.format() }); }
    catch (error) { message('summary-message', error.message, true); return; }
    void this.saveFormat();
    const id = ++this.sequence;
    const model = this.getSettings()?.model ?? '';
    this.job = { id, text: '', thinking: false, range, model };
    this.result = null;
    message('summary-message');
    this.render();
    let note, failed = false;
    try {
      const response = await this.api.summarize(id, request.messages);
      if (this.job?.id !== id) return;
      this.result = { text: response.text, model: response.model || model, range };
      note = request.detail === 'full' && !request.omitted ? '' : '记录较多，已省略部分任务的细节。';
    } catch (error) {
      if (this.job?.id !== id) return;
      const partial = this.job.text.trim();
      this.result = partial ? { text: partial, model, range, partial: true } : null;
      note = error.message || '生成失败，请重试。';
      failed = note !== CANCELLED;
    }
    this.job = null;
    message('summary-message', note, failed);
    this.render();
    if (!this.open) toast(failed ? 'AI 总结未完成：' + note : 'AI 总结已生成', () => this.show(), '查看', 12000);
  }

  stop() {
    const job = this.job;
    if (!job) return;
    this.job = null;
    const partial = job.text.trim();
    if (partial) this.result = { text: partial, model: job.model, range: job.range, partial: true };
    message('summary-message', CANCELLED);
    this.render();
    this.api.cancelSummary(job.id).catch(() => {});
  }

  receive(delta) {
    if (!this.job || delta?.id !== this.job.id) return;
    if (typeof delta.text === 'string') this.job.text += delta.text;
    if (delta.thinking) this.job.thinking = true;
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => { this.frame = 0; if (this.job) this.renderOutput(); });
  }

  async copy() {
    const text = this.result?.text;
    if (!text) return;
    try { await navigator.clipboard.writeText(text); }
    catch {
      const area = el('textarea', 'sr-only');
      area.value = text;
      $('summary-dialog').append(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      if (!copied) { message('summary-message', '无法复制，请选中文字后手动复制。', true); return; }
    }
    message('summary-message', '已复制到剪贴板');
  }
}

export class AiSettingsForm {
  constructor({ api, onChange }) {
    this.api = api;
    this.onChange = onChange;
    this.settings = null;
    this.saving = false;
    $('ai-form').addEventListener('submit', event => { event.preventDefault(); void this.save(); });
    $('ai-key-clear').addEventListener('click', () => { void this.save({ apiKey: null }); });
  }

  load(settings) {
    this.settings = settings;
    this.reset();
  }

  /** Shows the saved values, dropping edits that were never saved. */
  reset() {
    $('ai-base-url').value = this.settings?.baseUrl ?? '';
    $('ai-model').value = this.settings?.model ?? '';
    $('ai-key').value = '';
    message('ai-message');
    this.render();
  }

  render() {
    const saved = Boolean(this.settings?.hasKey);
    $('ai-key-status').textContent = saved ? '已保存 ' + this.settings.keyHint : '未设置';
    $('ai-key').placeholder = saved ? '留空则保留已保存的 Key' : '本地模型通常不需要';
    $('ai-key-clear').hidden = !saved;
    $('ai-key-clear').disabled = this.saving;
    $('ai-save').disabled = this.saving;
  }

  async save(patch) {
    if (this.saving) return;
    const clearing = patch?.apiKey === null;
    patch ??= { baseUrl: $('ai-base-url').value, model: $('ai-model').value, ...($('ai-key').value.trim() ? { apiKey: $('ai-key').value } : {}) };
    this.saving = true;
    this.render();
    message('ai-message', '正在保存…');
    try {
      this.settings = await this.api.setAiSettings(patch);
      if (!clearing) {
        $('ai-base-url').value = this.settings.baseUrl;
        $('ai-model').value = this.settings.model;
      }
      if (Object.hasOwn(patch, 'apiKey')) $('ai-key').value = '';
      message('ai-message', clearing ? '已清除 API Key' : '已保存');
      this.onChange(this.settings);
    } catch (error) { message('ai-message', error.message || '保存失败，请重试。', true); }
    finally { this.saving = false; this.render(); }
  }
}
