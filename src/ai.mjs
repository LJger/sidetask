// OpenAI-compatible chat completions for task summaries. The desktop app
// performs the same steps in src-tauri/src/ai.rs; both follow the cases in
// tests/fixtures/ai-contract.json. The browser preview streams with fetch.
export const NOT_CONFIGURED = '请先在设置中填写 AI 接口地址和模型。';
export const CANCELLED = '已停止生成。';
export const EMPTY_AI_SETTINGS = Object.freeze({ baseUrl: '', model: '', apiKey: null, format: '' });
const ERROR_BODY_LIMIT = 64 * 1024;
const EMPTY = 'AI 接口没有返回内容。';
const UNREADABLE = 'AI 接口返回了无法识别的数据。';
const TOO_LARGE = 'AI 接口返回的内容过大。';
const TOO_LONG = 'AI 返回的内容过长，已停止。';
const INVALID_URL = '接口地址格式不正确。';
const INVALID_SETTINGS = 'AI 设置格式不正确。';
const INVALID_MODEL = '模型名称最多 200 个字符，且不能包含控制字符。';
const INVALID_KEY = 'API Key 格式不正确，请粘贴完整的 Key。';
const INVALID_FORMAT = '输出格式最多 4000 个字符，且不能包含控制字符。';
const INVALID_REQUEST = '总结请求格式不正确。';
const MAX_RAW = 4 * 1024 * 1024;
const MAX_TEXT = 100000;
const MAX_PROMPT = 200000;
const MAX_MESSAGES = 8;

// Whitespace, trimming and lower-casing follow Rust's definitions exactly.
const trim = text => text.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, '');
const lowerAscii = text => text.replace(/[A-Z]/g, letter => letter.toLowerCase());
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const at = (value, ...path) => path.reduce((node, key) => typeof key === 'number'
  ? (Array.isArray(node) ? node[key] : undefined)
  : (isObject(node) && Object.hasOwn(node, key) ? node[key] : undefined), value);
const blank = bytes => bytes.every(byte => byte === 9 || byte === 10 || byte === 12 || byte === 13 || byte === 32);
const validKey = key => /^[\x21-\x7e]{1,4096}$/.test(key);
const DATA = new TextEncoder().encode('data:');
const DONE = new TextEncoder().encode('[DONE]');
const startsWith = (bytes, prefix) => bytes.length >= prefix.length && prefix.every((byte, index) => bytes[index] === byte);

function concat(...parts) {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) { result.set(part, offset); offset += part.length; }
  return result;
}

function decode(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error(UNREADABLE); }
}

function parse(bytes) {
  try { return JSON.parse(decode(bytes)); }
  catch { throw new Error(UNREADABLE); }
}

/** Collapses whitespace and shortens text to at most `max` characters. */
export function clip(text, max) {
  const characters = Array.from(text.split(/\p{White_Space}+/u).filter(Boolean).join(' '));
  return characters.length > max ? characters.slice(0, max).join('') + '…' : characters.join('');
}

function errorMessage(value) {
  const error = at(value, 'error');
  if (isObject(error)) {
    const message = at(error, 'message');
    return clip(typeof message === 'string' ? message : '', 300) || '未知错误';
  }
  if (typeof error === 'string') return clip(error, 300) || null;
  return null;
}

/** The chat completions URL for a base address, root or complete endpoint. */
export function chatEndpoint(base) {
  const trimmed = trim(base);
  const scheme = ['https://', 'http://'].find(prefix => lowerAscii(trimmed).startsWith(prefix));
  if (!scheme) throw new Error('接口地址需以 http:// 或 https:// 开头。');
  const url = trimmed.replace(/\/+$/, '');
  const rest = url.slice(scheme.length);
  if (/[?#]/.test(rest)) throw new Error('接口地址不能包含 ? 或 #。');
  if (!rest || rest.startsWith('/') || Array.from(url).length > 500 || /[\p{White_Space}\p{Cc}]/u.test(url)) throw new Error(INVALID_URL);
  return lowerAscii(url).endsWith('/chat/completions') ? url : url + '/chat/completions';
}

/** The settings as the interface sees them; the key itself stays behind. */
export function publicAiSettings(settings) {
  const key = settings.apiKey === null ? null : Array.from(settings.apiKey);
  return { baseUrl: settings.baseUrl, model: settings.model, hasKey: key !== null,
    keyHint: key === null ? null : key.length < 8 ? '已设置' : '…' + key.slice(-4).join(''), format: settings.format };
}

export function patchAiSettings(settings, patch) {
  if (!isObject(patch)) throw new Error(INVALID_SETTINGS);
  const text = key => {
    if (patch[key] === undefined) return undefined;
    if (typeof patch[key] !== 'string') throw new Error(INVALID_SETTINGS);
    return trim(patch[key]);
  };
  const next = { ...settings };
  const url = text('baseUrl');
  if (url !== undefined) {
    if (url) chatEndpoint(url);
    next.baseUrl = url.replace(/\/+$/, '');
  }
  const model = text('model');
  if (model !== undefined) {
    if (Array.from(model).length > 200 || /\p{Cc}/u.test(model)) throw new Error(INVALID_MODEL);
    next.model = model;
  }
  if (patch.apiKey === null) next.apiKey = null;
  else if (typeof patch.apiKey === 'string') {
    if (!validKey(trim(patch.apiKey))) throw new Error(INVALID_KEY);
    next.apiKey = trim(patch.apiKey);
  } else if (patch.apiKey !== undefined) throw new Error(INVALID_SETTINGS);
  if (patch.format !== undefined) {
    if (typeof patch.format !== 'string') throw new Error(INVALID_SETTINGS);
    const format = trim(patch.format.replace(/\r\n?/g, '\n'));
    if (Array.from(format).length > 4000 || /[^\P{Cc}\n\t]/u.test(format)) throw new Error(INVALID_FORMAT);
    next.format = format;
  }
  return next;
}

/** Saved settings with each damaged field dropped on its own. */
export function restoreAiSettings(value) {
  let settings = { ...EMPTY_AI_SETTINGS };
  for (const key of ['baseUrl', 'model', 'apiKey', 'format']) {
    try { settings = patchAiSettings(settings, { [key]: at(value, key) }); }
    catch { /* Keep the other fields. */ }
  }
  return settings;
}

export function chatRequest(settings, messages) {
  if (!settings.baseUrl || !settings.model) throw new Error(NOT_CONFIGURED);
  const url = chatEndpoint(settings.baseUrl);
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) throw new Error(INVALID_REQUEST);
  let units = 0;
  const clean = messages.map(message => {
    const role = at(message, 'role'), content = at(message, 'content');
    if (!['system', 'user', 'assistant'].includes(role) || typeof content !== 'string') throw new Error(INVALID_REQUEST);
    units += content.length;
    return { role, content };
  });
  if (units > MAX_PROMPT) throw new Error('所选范围的任务内容过多，请缩短时间范围。');
  const headers = { 'Content-Type': 'application/json' };
  if (settings.apiKey !== null) headers.Authorization = 'Bearer ' + settings.apiKey;
  return { url, headers, body: JSON.stringify({ model: settings.model, messages: clean, stream: true }) };
}

/**
 * Incremental reader for a chat completions response. Streams arrive as
 * server-sent events; a server that ignores `stream: true` answers with one
 * JSON body instead, which is read once the response ends.
 */
export class ChatStream {
  #line = new Uint8Array(0);
  #event = null;
  #raw = [];
  #rawLength = 0;
  #streaming = false;
  #done = false;
  #thinking = false;
  #text = '';

  /** Whether the server has signalled the end of the stream. */
  get done() { return this.#done; }

  push(bytes) {
    const update = { text: '', thinking: false };
    if (!this.#streaming) {
      if (this.#rawLength + bytes.length > MAX_RAW) throw new Error(TOO_LARGE);
      this.#raw.push(bytes.slice());
      this.#rawLength += bytes.length;
    }
    let start = 0;
    while (start < bytes.length) {
      const newline = bytes.indexOf(10, start);
      const end = newline === -1 ? bytes.length : newline + 1;
      this.#line = concat(this.#line, bytes.subarray(start, end));
      if (this.#line.length > MAX_RAW) throw new Error(TOO_LARGE);
      start = end;
      if (newline !== -1) {
        const line = this.#line;
        this.#line = new Uint8Array(0);
        this.#consume(line, update);
      }
    }
    return update;
  }

  /** The complete reply once the response has ended. */
  finish() {
    const update = { text: '', thinking: false };
    const line = this.#line;
    this.#line = new Uint8Array(0);
    if (line.length) this.#consume(line, update);
    this.#dispatch(update);
    if (!this.#streaming) {
      const raw = concat(...this.#raw);
      if (blank(raw)) throw new Error(EMPTY);
      const value = parse(raw);
      const message = errorMessage(value);
      if (message !== null) throw new Error('AI 接口返回错误：' + message);
      const reply = at(value, 'choices', 0, 'message');
      if (!isObject(reply)) throw new Error(UNREADABLE);
      const content = at(reply, 'content');
      this.#append(typeof content === 'string' ? content : '', update);
    }
    const text = trim(this.#text);
    if (!text) throw new Error(EMPTY);
    return text;
  }

  #consume(bytes, update) {
    let end = bytes.length;
    if (bytes[end - 1] === 10) end--;
    if (bytes[end - 1] === 13) end--;
    const line = bytes.subarray(0, end);
    if (!line.length) { this.#dispatch(update); return; }
    // Comments, event names and ids carry nothing a summary needs.
    if (!startsWith(line, DATA)) return;
    const data = line.subarray(line[5] === 32 ? 6 : 5);
    if (!this.#streaming) {
      this.#streaming = true;
      this.#raw = [];
    }
    this.#event = this.#event === null ? data.slice() : concat(this.#event, Uint8Array.of(10), data);
    if (this.#event.length > MAX_RAW) throw new Error(TOO_LARGE);
  }

  #dispatch(update) {
    const data = this.#event;
    this.#event = null;
    if (data === null || this.#done || blank(data)) return;
    if (data.length === DONE.length && startsWith(data, DONE)) { this.#done = true; return; }
    const value = parse(data);
    const message = errorMessage(value);
    if (message !== null) throw new Error('AI 接口返回错误：' + message);
    const delta = at(value, 'choices', 0, 'delta');
    const content = at(delta, 'content');
    if (typeof content === 'string') this.#append(content, update);
    const reasoning = ['reasoning_content', 'reasoning'].some(key => {
      const text = at(delta, key);
      return typeof text === 'string' && text.length > 0;
    });
    if (reasoning && !this.#thinking && !this.#text) {
      this.#thinking = true;
      update.thinking = true;
    }
  }

  #append(text, update) {
    if (this.#text.length + text.length > MAX_TEXT) throw new Error(TOO_LONG);
    this.#text += text;
    update.text += text;
  }
}

/** The message for a response with an unsuccessful HTTP status. */
export function httpError(status, body) {
  const reason = status === 401 || status === 403 ? 'API Key 无效或没有访问权限'
    : status === 404 ? '接口地址或模型不存在，请检查地址是否需要包含 /v1'
    : status === 408 || status === 504 ? 'AI 接口响应超时'
    : status === 413 ? '请求内容过多，请缩短时间范围'
    : status === 429 ? '请求过于频繁或额度不足'
    : status >= 500 && status <= 599 ? 'AI 服务暂时不可用' : 'AI 接口请求失败';
  let detail = null, value, json = true;
  try { value = JSON.parse(body); } catch { json = false; }
  if (json) {
    detail = errorMessage(value);
    if (detail === null) {
      const message = ['message', 'detail'].map(key => at(value, key)).find(item => typeof item === 'string');
      detail = message === undefined ? null : clip(message, 200) || null;
    }
  // A proxy's HTML error page says nothing useful in one line.
  } else if (!/^\p{White_Space}*</u.test(body)) detail = clip(body, 200) || null;
  return detail ? `${reason}（${status}）：${detail}` : `${reason}（${status}）。`;
}

async function readText(response, limit) {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks = [];
  let length = 0;
  while (length < limit) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }
  reader.cancel().catch(() => {});
  return new TextDecoder().decode(concat(...chunks).subarray(0, limit));
}

/** Sends a chat request with fetch and reports text as it streams in. */
export async function streamChat(request, { signal, onUpdate, fetch: send = globalThis.fetch } = {}) {
  let response;
  try { response = await send(request.url, { method: 'POST', headers: request.headers, body: request.body, signal }); }
  catch { throw new Error(signal?.aborted ? CANCELLED : '无法连接 AI 接口。网页预览受浏览器安全策略限制，请在桌面版中使用。'); }
  if (!response.ok) {
    let body = '';
    try { body = await readText(response, ERROR_BODY_LIMIT); }
    catch { if (signal?.aborted) throw new Error(CANCELLED); }
    throw new Error(httpError(response.status, body));
  }
  const stream = new ChatStream();
  const reader = response.body.getReader();
  while (!stream.done) {
    let chunk;
    try { chunk = await reader.read(); }
    catch { throw new Error(signal?.aborted ? CANCELLED : 'AI 接口连接中断，请重试。'); }
    if (chunk.done) break;
    const update = stream.push(chunk.value);
    if (update.text || update.thinking) onUpdate?.(update);
  }
  reader.cancel().catch(() => {});
  if (signal?.aborted) throw new Error(CANCELLED);
  return stream.finish();
}
