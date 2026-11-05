import test from 'node:test';
import assert from 'node:assert/strict';
import { createTauriBridge } from '../src/tauri-bridge.mjs';

test('late IPC replies and events cannot replace a newer committed state', async t => {
  const events=new Map(); let resolve;
  globalThis.window={__TAURI__:{core:{invoke:()=>new Promise(done=>{resolve=done;})},event:{listen:async(name,callback)=>{events.set(name,callback);}}}};
  t.after(()=>delete globalThis.window);
  const api=await createTauriBridge();
  const changes=[]; api.onStateChange(state=>changes.push(state));
  const operation=api.addTask({title:'first'});
  events.get('state:changed')({payload:{revision:2,state:{tasks:['first','second']}}});
  resolve({revision:1,state:{tasks:['first']},result:{id:'first'}});
  const result=await operation;
  assert.deepEqual(result.state.tasks,['first','second']);
  assert.equal(result.result.id,'first');
  events.get('state:changed')({payload:{revision:1,state:{tasks:['first']}}});
  assert.equal(changes.length,1);
});

test('early tray actions survive bridge setup and backend errors stay usable', async t => {
  globalThis.window={__TAURI__:{core:{invoke:async()=>{throw '保存失败，请重试。';}},event:{listen:async(name,callback)=>{
    if(name==='app:action') callback({payload:'new-task'});
  }}}};
  t.after(()=>delete globalThis.window);
  const api=await createTauriBridge();
  const actions=[]; api.onAction(action=>actions.push(action));
  assert.deepEqual(actions,['new-task']);
  await assert.rejects(api.addTask({title:'x'}),/保存失败/);
});

test('a commit is delivered once regardless of event and reply order', async t => {
  const events = new Map(); let resolve;
  globalThis.window = { __TAURI__: { core: { invoke: () => new Promise(done => { resolve = done; }) }, event: { listen: async (name, callback) => { events.set(name, callback); } } } };
  t.after(() => delete globalThis.window);
  const api = await createTauriBridge(), changes = [];
  api.onStateChange(state => changes.push(state));
  for (const [revision, eventFirst] of [[1, true], [2, false]]) {
    const payload = { revision, state: { tasks: [revision] } };
    const operation = api.addTask({ title: 'x' });
    if (eventFirst) events.get('state:changed')({ payload });
    resolve(structuredClone(payload));
    const response = await operation;
    if (!eventFirst) events.get('state:changed')({ payload });
    assert.equal(changes.length, revision);
    assert.equal(response.state, changes.at(-1));
  }
});

test('summary deltas reach subscribers and AI requests use their commands', async t => {
  const events = new Map(), calls = [];
  globalThis.window = { __TAURI__: { core: { invoke: async (name, payload) => {
    calls.push(payload);
    return payload.command === 'ai:summarize' ? { id: 7, text: '完成', model: 'm' } : null;
  } }, event: { listen: async (name, callback) => { events.set(name, callback); } } } };
  t.after(() => delete globalThis.window);
  const api = await createTauriBridge();
  const deltas = [];
  api.onSummaryDelta(delta => deltas.push(delta));
  events.get('ai:delta')({ payload: { id: 7, text: '完', thinking: false } });
  assert.deepEqual(deltas, [{ id: 7, text: '完', thinking: false }]);
  assert.deepEqual(await api.summarize(7, [{ role: 'user', content: 'x' }]), { id: 7, text: '完成', model: 'm' });
  await api.cancelSummary(7);
  await api.setAiSettings({ model: 'm' });
  await api.getAiSettings();
  assert.deepEqual(calls, [
    { command: 'ai:summarize', args: { id: 7, messages: [{ role: 'user', content: 'x' }] } },
    { command: 'ai:cancel', args: { id: 7 } },
    { command: 'ai:configure', args: { patch: { model: 'm' } } },
    { command: 'ai:settings', args: {} },
  ]);
});
