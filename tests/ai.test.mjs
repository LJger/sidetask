import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { CANCELLED, ChatStream, chatEndpoint, chatRequest, httpError, patchAiSettings, publicAiSettings, restoreAiSettings, streamChat } from '../src/ai.mjs';

const contract = JSON.parse(await readFile(new URL('./fixtures/ai-contract.json', import.meta.url), 'utf8'));
const expect = (operation, check, error) => {
  if (error) assert.throws(operation, { message: error });
  else check(operation());
};

test('endpoints follow the shared contract', () => {
  for (const item of contract.endpoints) expect(() => chatEndpoint(item.base), url => assert.equal(url, item.url, item.base), item.error);
});

test('settings follow the shared contract', () => {
  for (const item of contract.settings) {
    expect(() => patchAiSettings(item.before, item.patch), after => {
      assert.deepEqual(after, item.after);
      if (item.public) assert.deepEqual(publicAiSettings(after), item.public);
    }, item.error);
  }
});

test('requests follow the shared contract', () => {
  for (const item of contract.requests) {
    expect(() => chatRequest(item.settings, item.messages), request => {
      assert.equal(request.url, item.url);
      assert.deepEqual(request.headers, item.headers);
      assert.deepEqual(JSON.parse(request.body), item.body);
    }, item.error);
  }
  const settings = { baseUrl: 'http://127.0.0.1:1/v1', model: 'm', apiKey: null };
  const message = length => [{ role: 'user', content: '任'.repeat(length) }];
  assert.ok(chatRequest(settings, message(200000)));
  assert.throws(() => chatRequest(settings, message(200001)), { message: '所选范围的任务内容过多，请缩短时间范围。' });
});

function read(body, size) {
  const stream = new ChatStream();
  let streamed = '', thinking = false;
  for (let start = 0; start < body.length; start += size) {
    const update = stream.push(body.subarray(start, start + size));
    streamed += update.text;
    thinking ||= update.thinking;
  }
  const done = stream.done;
  return { text: stream.finish(), streamed, thinking, done };
}

test('streams follow the shared contract in any chunking', () => {
  for (const item of contract.streams) {
    const body = new TextEncoder().encode(item.body);
    for (const size of [Math.max(1, body.length), 1, 7]) {
      expect(() => read(body, size), result => assert.deepEqual(result,
        { text: item.text, streamed: item.streamed, thinking: item.thinking, done: item.done }, item.name + ' / ' + size), item.error);
    }
  }
});

test('streams reject invalid text and oversized replies', () => {
  assert.throws(() => new ChatStream().push(Uint8Array.of(...new TextEncoder().encode('data: {"choices":[{"delta":{"content":"'), 0xff, ...new TextEncoder().encode('"}}]}\n\n'))),
    { message: 'AI 接口返回了无法识别的数据。' });
  const stream = new ChatStream();
  const chunk = new TextEncoder().encode('data: ' + JSON.stringify({ choices: [{ delta: { content: '长'.repeat(60000) } }] }) + '\n\n');
  assert.equal(stream.push(chunk).text.length, 60000);
  assert.throws(() => stream.push(chunk), { message: 'AI 返回的内容过长，已停止。' });
  const large = new ChatStream();
  for (let index = 0; index < 4; index++) large.push(new Uint8Array(1024 * 1024).fill(120));
  assert.throws(() => large.push(Uint8Array.of(120)), { message: 'AI 接口返回的内容过大。' });
  // A line that merely starts with other text is never decoded or rejected.
  const prose = new ChatStream();
  prose.push(new TextEncoder().encode('非流式\n'));
  assert.throws(() => prose.finish(), { message: 'AI 接口返回了无法识别的数据。' });
});

test('http errors follow the shared contract', () => {
  for (const item of contract.httpErrors) assert.equal(httpError(item.status, item.body), item.message);
});

test('saved preview settings drop only damaged fields', () => {
  assert.deepEqual(restoreAiSettings({ baseUrl: 'ftp://x', model: ' m2 ', apiKey: 'k e y', format: 7 }), { baseUrl: '', model: 'm2', apiKey: null, format: '' });
  assert.deepEqual(restoreAiSettings(null), { baseUrl: '', model: '', apiKey: null, format: '' });
  assert.deepEqual(restoreAiSettings({ baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'sk-12345678', format: '1、项目执行' }),
    { baseUrl: 'https://a.example/v1', model: 'm', apiKey: 'sk-12345678', format: '1、项目执行' });
});

function respond(chunks, init = {}) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  }), init);
}

test('streamChat posts the request and reports text as it arrives', async () => {
  const calls = [], updates = [];
  const request = chatRequest({ baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: 'sk-1' }, [{ role: 'user', content: 'U' }]);
  const fetch = async (url, options) => {
    calls.push({ url, ...options });
    return respond(['data: {"choices":[{"delta":{"content":"第一', '段"}}]}\n\n', 'data: {"choices":[{"delta":{"content":"，第二段"}}]}\n\ndata: [DONE]\n\n']);
  };
  const text = await streamChat(request, { fetch, onUpdate: update => updates.push(update) });
  assert.equal(text, '第一段，第二段');
  assert.deepEqual(updates.map(update => update.text), ['第一段', '，第二段']);
  assert.equal(calls[0].url, 'https://api.example.com/v1/chat/completions');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer sk-1');
  assert.equal(JSON.parse(calls[0].body).stream, true);
});

test('streamChat explains failed responses and stops when aborted', async () => {
  const request = chatRequest({ baseUrl: 'https://api.example.com/v1', model: 'm1', apiKey: null }, [{ role: 'user', content: 'U' }]);
  await assert.rejects(streamChat(request, { fetch: async () => respond(['{"error":{"message":"bad key"}}'], { status: 401 }) }),
    { message: 'API Key 无效或没有访问权限（401）：bad key' });
  await assert.rejects(streamChat(request, { fetch: async () => { throw new TypeError('Failed to fetch'); } }),
    { message: '无法连接 AI 接口。网页预览受浏览器安全策略限制，请在桌面版中使用。' });
  const controller = new AbortController();
  const pending = streamChat(request, {
    signal: controller.signal,
    fetch: async (url, { signal }) => new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"半"}}]}\n\n'));
        signal.addEventListener('abort', () => stream.error(new DOMException('aborted', 'AbortError')));
      },
    })),
    onUpdate: () => controller.abort(),
  });
  await assert.rejects(pending, { message: CANCELLED });
});
