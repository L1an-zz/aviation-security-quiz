export const STORAGE_KEY = 'securityQuizStateV1';
const VERSION = 1;

export function createDefaultState() {
  return {
    version: VERSION,
    settings: { single: 20, multi: 20, judge: 20 },
    study: {
      filter: 'all',
      positions: { all: 0, single: 0, multi: 0, judge: 0, wrong: 0 },
      results: {},
      active: null,
      order: 'sequential',
      ids: [],
    },
    wrongIds: [],
    wrongBook: {},
    exam: null,
    lastExam: null,
  };
}

export const THEORY_WRONG_SOURCE_LABELS = {
  study: '理论学习',
  exam: '理论考试',
};

function isWrongSource(source) {
  return source === 'study' || source === 'exam';
}

function normalizeWrongEntry(entry) {
  if (!isRecord(entry)) return null;
  const sources = Array.isArray(entry.sources)
    ? [...new Set(entry.sources.filter(isWrongSource))]
    : [];
  const wrongCount = Number.isInteger(entry.wrongCount) && entry.wrongCount > 0 ? entry.wrongCount : 1;
  return { sources, wrongCount };
}

export function migrateTheoryWrongBook(parsed) {
  const book = {};
  const raw = parsed?.wrongBook;
  if (isRecord(raw)) {
    for (const [id, entry] of Object.entries(raw)) {
      if (typeof id !== 'string' || !id) continue;
      const normalized = normalizeWrongEntry(entry);
      if (normalized) book[id] = normalized;
    }
  }
  const wrongIds = Array.isArray(parsed?.wrongIds) ? parsed.wrongIds : [];
  const results = isRecord(parsed?.study?.results) ? parsed.study.results : {};
  for (const id of wrongIds) {
    if (typeof id !== 'string' || !id) continue;
    if (!book[id]) {
      const sources = results[id] === false ? ['study'] : [];
      book[id] = { sources, wrongCount: 1 };
    }
  }
  return book;
}

export function theoryWrongSourceLabel(sources) {
  const labels = (sources ?? []).map((source) => THEORY_WRONG_SOURCE_LABELS[source]).filter(Boolean);
  return labels.length ? labels.join('、') : '历史错题';
}

function recordWrongMeta(book, questionId, source) {
  const next = { ...(book ?? {}) };
  const current = next[questionId]
    ? { sources: [...next[questionId].sources], wrongCount: next[questionId].wrongCount }
    : { sources: [], wrongCount: 0 };
  if (isWrongSource(source) && !current.sources.includes(source)) current.sources.push(source);
  current.wrongCount += 1;
  next[questionId] = current;
  return next;
}

function removeWrongMeta(book, questionId) {
  const next = { ...(book ?? {}) };
  delete next[questionId];
  return next;
}

function syncWrongIds(state) {
  const ids = new Set([...(state.wrongIds ?? []), ...Object.keys(state.wrongBook ?? {})]);
  state.wrongIds = [...ids];
  const book = {};
  for (const id of state.wrongIds) {
    book[id] = state.wrongBook?.[id] ?? { sources: [], wrongCount: 1 };
  }
  state.wrongBook = book;
  return state;
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isLetterArray(value) {
  return Array.isArray(value) && value.every((letter) => typeof letter === 'string' && /^[A-Z]$/.test(letter));
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function isValidExam(exam) {
  if (exam === null) return true;
  if (!isRecord(exam) || !Array.isArray(exam.questionIds) || exam.questionIds.length === 0) return false;
  if (!exam.questionIds.every((id) => typeof id === 'string')) return false;
  if (!isNonNegativeInteger(exam.index) || exam.index >= exam.questionIds.length || !isRecord(exam.answers)) return false;
  return Object.values(exam.answers).every(isLetterArray);
}

function isValidActiveStudy(active) {
  return active === null || (isRecord(active)
    && ['all', 'single', 'multi', 'judge', 'wrong'].includes(active.filter)
    && typeof active.questionId === 'string'
    && isLetterArray(active.selected)
    && typeof active.checked === 'boolean');
}

function isValidState(value) {
  return isRecord(value)
    && value.version === VERSION
    && isRecord(value.settings)
    && ['single', 'multi', 'judge'].every((type) => isNonNegativeInteger(value.settings[type]))
    && isRecord(value.study)
    && ['all', 'single', 'multi', 'judge', 'wrong'].includes(value.study.filter)
    && isRecord(value.study.positions)
    && ['all', 'single', 'multi', 'judge', 'wrong'].every((filter) => isNonNegativeInteger(value.study.positions[filter]))
    && isRecord(value.study.results)
    && Object.values(value.study.results).every((result) => typeof result === 'boolean')
    && isValidActiveStudy(value.study.active)
    && (value.study.order === undefined || value.study.order === 'sequential' || value.study.order === 'shuffle')
    && (value.study.ids === undefined || (Array.isArray(value.study.ids) && value.study.ids.every((id) => typeof id === 'string')))
    && Array.isArray(value.wrongIds) && value.wrongIds.every((id) => typeof id === 'string')
    && (value.wrongBook === undefined || isRecord(value.wrongBook))
    && isValidExam(value.exam)
    && (value.lastExam === null || isRecord(value.lastExam));
}

function normalizeState(state) {
  const next = JSON.parse(JSON.stringify(state));
  next.study.order = next.study.order === 'shuffle' ? 'shuffle' : 'sequential';
  next.study.ids = Array.isArray(next.study.ids) ? next.study.ids.filter((id) => typeof id === 'string') : [];
  next.wrongBook = migrateTheoryWrongBook(next);
  return syncWrongIds(next);
}

export function loadState(storage) {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (parsed?.version === VERSION && isRecord(parsed.study) && !('active' in parsed.study)) {
      parsed.study.active = null;
    }
    return isValidState(parsed) ? normalizeState(parsed) : createDefaultState();
  } catch {
    return createDefaultState();
  }
}

export function saveState(storage, state) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function recordStudyResult(state, { questionId, correct }) {
  const next = JSON.parse(JSON.stringify(state));
  next.study.results[questionId] = Boolean(correct);
  next.wrongBook = migrateTheoryWrongBook(next);
  const wrongIds = new Set(next.wrongIds);
  if (correct) {
    wrongIds.delete(questionId);
    next.wrongBook = removeWrongMeta(next.wrongBook, questionId);
  } else {
    wrongIds.add(questionId);
    next.wrongBook = recordWrongMeta(next.wrongBook, questionId, 'study');
  }
  next.wrongIds = [...wrongIds];
  return syncWrongIds(next);
}

export function recordExamResults(state, results) {
  const next = JSON.parse(JSON.stringify(state));
  next.wrongBook = migrateTheoryWrongBook(next);
  const wrongIds = new Set(next.wrongIds);
  for (const { questionId, correct } of results) {
    if (correct) {
      wrongIds.delete(questionId);
      next.wrongBook = removeWrongMeta(next.wrongBook, questionId);
    } else {
      wrongIds.add(questionId);
      next.wrongBook = recordWrongMeta(next.wrongBook, questionId, 'exam');
    }
  }
  next.wrongIds = [...wrongIds];
  return syncWrongIds(next);
}

export function removeTheoryWrong(state, questionId) {
  const next = JSON.parse(JSON.stringify(state));
  next.wrongBook = removeWrongMeta(migrateTheoryWrongBook(next), questionId);
  next.wrongIds = (next.wrongIds ?? []).filter((id) => id !== questionId);
  return syncWrongIds(next);
}

export function clearTheoryWrongBook(state) {
  const next = JSON.parse(JSON.stringify(state));
  next.wrongIds = [];
  next.wrongBook = {};
  return next;
}

export function clearState(storage) {
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // The in-memory reset still succeeds when browser storage is unavailable.
  }
  return createDefaultState();
}

