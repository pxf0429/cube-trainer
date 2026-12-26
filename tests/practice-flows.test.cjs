require('./register.cjs');
const test = require('node:test');
const assert = require('node:assert/strict');
const { PracticeClock } = require('../src/lib/PracticeClock.ts');
const { BlindfoldTrainer } = require('../src/BlindfoldTrainer.ts');
const { makeEntry, loadBLDStore, acceptsRecallAnswer, recallAnswers } = require('../src/lib/Blindfold.ts');

test('question time only includes visible intervals, even with repeated renders and pauses', () => {
  const clock = new PracticeClock();
  assert.equal(clock.read(500), 0);
  clock.setRunning(true, 500);
  clock.setRunning(true, 750);
  clock.setRunning(false, 1000);
  clock.setRunning(false, 2000);
  assert.equal(clock.read(5000), 500);
  clock.setRunning(true, 6000);
  assert.equal(clock.read(6200), 700);
  clock.setRunning(false, 6400);
  assert.equal(clock.read(10000), 900);
});

test('reverse recall displays and accepts every matching code within the active range', () => {
  const store = loadBLDStore(null);
  const first = makeEntry('AB', 'Apple Pie');
  store.entries = [first, makeEntry('CD', 'apple   pie'), makeEntry('EF', 'Apple Pie', 'corner'),
    makeEntry('CI', 'Apple Pie'), makeEntry('AB', '苹果派')];
  store.group = 'edge';
  assert.deepEqual(recallAnswers(first, 'word-code', store), ['AB', 'CD']);
  assert.equal(acceptsRecallAnswer('c d', first, 'word-code', store), true);
  for (const wrong of ['EF', 'CI', 'not a code', '']) {
    assert.equal(acceptsRecallAnswer(wrong, first, 'word-code', store), false);
  }
  assert.equal(acceptsRecallAnswer('苹果派', first, 'code-word', store), true);
  assert.equal(acceptsRecallAnswer('APPLE PIE', first, 'code-word', store), true);
  assert.equal(acceptsRecallAnswer('苹果', first, 'code-word', store), false);
});

test('image prompts accept a shared image but distinguish different images of the same word', () => {
  const store = loadBLDStore(null);
  const first = makeEntry('AB', '苹果'), other = makeEntry('CD', '苹果'), alias = makeEntry('EF', '水果');
  first.image = { url: 'https://example.com/apple.png' };
  other.image = { url: 'https://example.com/other.png' };
  alias.image = { ...first.image };
  store.entries = [first, other, alias];
  assert.deepEqual(recallAnswers(first, 'image-code', store), ['AB', 'EF']);
  assert.equal(acceptsRecallAnswer('ef', first, 'image-code', store), true);
  assert.equal(acceptsRecallAnswer('CD', first, 'image-code', store), false);
});

test('deleting a word used in a sequence cannot leave a broken training view', () => {
  const t = new BlindfoldTrainer(() => {}, () => {});
  t.store.entries = [makeEntry('AB', '苹果'), makeEntry('CD', '橙子')];
  t.mode = 'sequence';
  t.newSequence();
  t.editing = t.sequence.ids[0];
  t.click({ target: { closest: () => ({ dataset: { bldAction: 'delete-word' }, hasAttribute: () => false }) } });
  t.view = 'train';
  assert.equal(t.sequence, null);
  assert.match(t.markup(), /data-bld-action="new-sequence"/);
  assert.equal(t.store.entries.length, 1);
});

test('finishing the last due sequence leaves a usable empty state', () => {
  const t = new BlindfoldTrainer(() => {}, () => {});
  t.store.entries = [makeEntry('AB', '苹果')];
  t.mode = 'sequence'; t.view = 'train'; t.filter = 'due';
  t.newSequence();
  t.sequence.stage = 'recall';
  t.sequence.answers = ['AB'];
  t.finishSequence();
  t.finishSequence();
  assert.equal(t.store.entries[0].reviews, 1);
  assert.match(t.markup(), /答对 1 \/ 1/);
  t.newSequence();
  assert.equal(t.sequence, null);
  assert.match(t.markup(), /当前范围没有可练习的词/);
});

// Exercise the actual event handlers with deterministic worker replies and no wall-clock waits.
test('EOLR keeps a question across tabs and pauses the timer until all overlays are gone', async t => {
  const listeners = {}, timer = {}, memory = new Map(), generated = [];
  let now = 0;
  const listen = (type, handler) => { listeners[type] = handler; };
  const app = {
    addEventListener: listen,
    querySelectorAll: () => [],
    querySelector: selector => selector === '[data-timer]' ? timer : null
  };
  const document = {
    hidden: false, addEventListener(type, handler) { if (type === 'visibilitychange') listen(type, handler); }, body: { style: { setProperty() {} } },
    querySelector: selector => selector === '#app' ? app : { classList: { add() {} } }
  };
  class Worker {
    postMessage(data) {
      if (data.type === 'init') this.onmessage({ data: { type: 'ready' } });
      else generated.push(scramble => this.onmessage({ data: { type: 'case', id: data.id, scramble } }));
    }
  }
  const globals = {
    Worker, document, performance: { now: () => now },
    window: { addEventListener: listen, setInterval() {}, setTimeout() {}, clearTimeout() {},
      requestAnimationFrame() {}, scrollTo() {}, matchMedia: () => ({ matches: false }) },
    localStorage: { getItem: key => memory.get(key), setItem: (key, value) => memory.set(key, value) }
  };
  const path = require.resolve('../src/app.ts');
  t.after(() => { delete require.cache[path]; });
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => old ? Object.defineProperty(globalThis, key, old) : delete globalThis[key]);
  }
  require(path);
  const click = dataset => listeners.click({ target: { closest: () => ({ dataset, hasAttribute: () => false }) } });
  const attempts = () => JSON.parse(memory.get('eolr-studio:v1')).attempts;
  await click({ module: 'eolr' });
  generated.shift()("M' U M2 U M'");
  now = 200; await click({ tab: 'library' });
  now = 2000; await click({ tab: 'practice' });
  assert.equal(generated.length, 0);
  now = 2100; await click({ action: 'help' });
  document.hidden = true; listeners.visibilitychange();
  now = 3000; await click({ action: 'close-modal' });
  now = 5000; document.hidden = false; listeners.visibilitychange();
  now = 5200; await click({ action: 'reveal' });
  assert.equal(attempts()[0].elapsed, 500);
  await click({ tab: 'history' });
  await click({ tab: 'practice' });
  await click({ rating: 'known' });
  assert.deepEqual(attempts().map(a => a.rating), ['known']);

  // Switching to an empty favorites list must invalidate a pending question.
  await click({ action: 'favorites' });
  generated.shift()("M' U M2 U M'");
  await click({ action: 'reveal' });
  assert.match(app.innerHTML, /还没有收藏题目/);
  assert.equal(attempts().length, 1);
});
