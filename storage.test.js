import assert from 'node:assert/strict';
import test from 'node:test';
import {
  STORAGE_KEY, clearTheoryWrongBook, createDefaultState, loadState, recordExamResults,
  recordStudyResult, saveState,
} from './storage.js';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    getItem(key) { return Object.hasOwn(data, key) ? data[key] : null; },
    setItem(key, value) { data[key] = String(value); },
    removeItem(key) { delete data[key]; },
  };
}

test('old theory records without wrongBook or study order still load', () => {
  const legacy = createDefaultState();
  delete legacy.wrongBook;
  delete legacy.study.order;
  delete legacy.study.ids;
  legacy.wrongIds = ['single-1', 'judge-2'];
  legacy.study.results = { 'single-1': false };
  const storage = memoryStorage({ [STORAGE_KEY]: JSON.stringify(legacy) });
  const loaded = loadState(storage);
  assert.deepEqual(loaded.wrongIds.sort(), ['judge-2', 'single-1']);
  assert.equal(loaded.wrongBook['single-1'].wrongCount, 1);
  assert.deepEqual(loaded.wrongBook['single-1'].sources, ['study']);
  assert.equal(loaded.study.order, 'sequential');
  assert.deepEqual(loaded.study.ids, []);
});

test('study and exam mistakes both enter the theory wrong book', () => {
  let state = createDefaultState();
  state = recordStudyResult(state, { questionId: 'single-1', correct: false });
  state = recordExamResults(state, [
    { questionId: 'multi-2', correct: false },
    { questionId: 'judge-3', correct: true },
  ]);
  assert.deepEqual(state.wrongIds.sort(), ['multi-2', 'single-1']);
  assert.deepEqual(state.wrongBook['single-1'].sources, ['study']);
  assert.deepEqual(state.wrongBook['multi-2'].sources, ['exam']);
  state = recordStudyResult(state, { questionId: 'single-1', correct: true });
  assert.deepEqual(state.wrongIds, ['multi-2']);
  state = clearTheoryWrongBook(state);
  assert.deepEqual(state.wrongIds, []);
  assert.deepEqual(state.wrongBook, {});
});

test('saving and loading keeps the migrated wrong book', () => {
  const storage = memoryStorage();
  let state = recordExamResults(createDefaultState(), [{ questionId: 'single-9', correct: false }]);
  assert.equal(saveState(storage, state), true);
  state = loadState(storage);
  assert.deepEqual(state.wrongIds, ['single-9']);
  assert.deepEqual(state.wrongBook['single-9'].sources, ['exam']);
});
