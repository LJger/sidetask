// Desktop AI summary checks against a local OpenAI-compatible server: the
// key stays encrypted on disk, requests carry the expected headers, replies
// stream as events, and errors and stopping reach the window.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';

const KEY = 'sk-native-check-0123456789';
const MESSAGES = [{ role: 'system', content: '系统提示' }, { role: 'user', content: '总结本周任务' }];
const delta = content => ({ choices: [{ delta: { content } }] });

function mockServer() {
  const requests = [];
  let slowClosed = null;
  const server = createServer((request, response) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { text += chunk; });
    request.on('end', () => {
      const body = JSON.parse(text);
      requests.push({ url: request.url, headers: request.headers, body });
      if (body.model === 'denied') {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: 'Incorrect API key provided' } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const send = part => response.write('data: ' + JSON.stringify(part) + '\n\n');
      if (body.model === 'slow') {
        // Keeps streaming until the app stops reading and closes the request.
        send(delta('开始'));
        const timer = setInterval(() => send(delta('…')), 100);
        slowClosed = new Promise(resolve => response.on('close', () => { clearInterval(timer); resolve(); }));
        return;
      }
      send({ choices: [{ delta: { reasoning_content: '思考' } }] });
      send(delta('## 本周'));
      send(delta('概况\n- 完成 1 项'));
      response.end('data: [DONE]\n\n');
    });
  });
  return { server, requests, slowClosed: () => slowClosed };
}

/** `run(fn, ...args)` evaluates fn in the app window and returns its result. */
export async function checkNativeAi({ directory, run }) {
  const summarize = (id, messages) => run(async (id, messages) => {
    const deltas = [];
    const off = window.sideTask.onSummaryDelta(update => deltas.push(update));
    try { return { result: await window.sideTask.summarize(id, messages), deltas }; }
    catch (error) { return { error: error.message, deltas }; }
    finally { off(); }
  }, id, messages);
  const configure = patch => run(patch => window.sideTask.setAiSettings(patch), patch);
  const mock = mockServer();
  await new Promise(resolve => mock.server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + mock.server.address().port + '/v1';
  try {
    assert.deepEqual(await run(() => window.sideTask.getAiSettings()), { baseUrl: '', model: '', hasKey: false, keyHint: null, format: '' });
    assert.equal((await summarize(1, MESSAGES)).error, '请先在设置中填写 AI 接口地址和模型。');

    const saved = await configure({ baseUrl: base + '/', model: 'mock-model', apiKey: KEY });
    assert.deepEqual(saved, { baseUrl: base, model: 'mock-model', hasKey: true, keyHint: '…6789', format: '' });
    const file = await readFile(path.join(directory, 'ai.json'), 'utf8');
    assert.ok(!file.includes(KEY) && !file.includes('0123456789'), 'ai.json must not contain the plaintext key');
    const stored = JSON.parse(file);
    assert.equal(stored.version, 1);
    assert.equal(stored.baseUrl, base);
    assert.match(stored.apiKey, /^[0-9a-f]{64,}$/);
    const tasks = await readFile(path.join(directory, 'tasks.json'), 'utf8');
    assert.ok(!tasks.includes(KEY));

    const streamed = await summarize(2, MESSAGES);
    assert.deepEqual(streamed.result, { id: 2, text: '## 本周概况\n- 完成 1 项', model: 'mock-model' });
    assert.deepEqual(streamed.deltas[0], { id: 2, text: '', thinking: true });
    assert.equal(streamed.deltas.map(item => item.text).join(''), '## 本周概况\n- 完成 1 项');
    const sent = mock.requests.at(-1);
    assert.equal(sent.url, '/v1/chat/completions');
    assert.equal(sent.headers.authorization, 'Bearer ' + KEY);
    assert.equal(sent.headers['content-type'], 'application/json');
    assert.deepEqual(sent.body, { model: 'mock-model', messages: MESSAGES, stream: true });

    await configure({ model: 'denied' });
    assert.equal((await summarize(3, MESSAGES)).error, 'API Key 无效或没有访问权限（401）：Incorrect API key provided');

    await configure({ model: 'slow' });
    const stopped = await run(async () => {
      const deltas = [];
      let first;
      const started = new Promise(resolve => { first = resolve; });
      const off = window.sideTask.onSummaryDelta(update => { deltas.push(update); first(); });
      const pending = window.sideTask.summarize(4, [{ role: 'user', content: '慢速' }]).then(() => null, error => error.message);
      await started;
      const cancelledAt = performance.now();
      await window.sideTask.cancelSummary(4);
      const error = await pending;
      off();
      return { error, deltas: deltas.length, elapsed: performance.now() - cancelledAt };
    });
    assert.equal(stopped.error, '已停止生成。');
    assert.ok(stopped.deltas >= 1);
    assert.ok(stopped.elapsed < 3000, 'stopping took ' + stopped.elapsed + ' ms');
    await Promise.race([mock.slowClosed(), delay(3000).then(() => { throw new Error('The stopped request stayed open'); })]);

    await configure({ baseUrl: 'http://127.0.0.1:1/v1' });
    assert.equal((await summarize(5, MESSAGES)).error, '无法连接 AI 接口，请检查网络或代理。');

    await configure({ baseUrl: base, model: 'mock-model' });
    const format = '1、项目执行：\r\n（1）开源情报：\r\n2、日常科研：';
    const formatted = await configure({ format: '  ' + format + '\n' });
    assert.equal(formatted.format, '1、项目执行：\n（1）开源情报：\n2、日常科研：');
    assert.equal(JSON.parse(await readFile(path.join(directory, 'ai.json'), 'utf8')).format, formatted.format);
    return { baseUrl: base, model: 'mock-model', hasKey: true, keyHint: '…6789', format: formatted.format };
  } finally {
    mock.server.closeAllConnections();
    mock.server.close();
  }
}
