const CATEGORY_ORDER = ['弹药', '枪支等武器', '管制器具', '钝器', '锐器', '工具', '火种', '烟火制品', '危险物品', '爆炸品', '高危爆炸品', '其他'];

export function categoryOrder(items) {
  const present = new Set(items.map((item) => item.category));
  const ordered = CATEGORY_ORDER.filter((category) => present.has(category));
  for (const category of present) {
    if (!ordered.includes(category)) ordered.push(category);
  }
  return ordered;
}

export function filterItems(items, { category = 'all', machine = 'all' } = {}) {
  return items.filter((item) => item.xrays.length > 0
    && (category === 'all' || item.category === category)
    && (machine === 'all' || item.machine === machine));
}

export function shuffled(items, random = Math.random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(random() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

export function columnKey(itemId, xrayIndex) {
  return `${itemId}:${xrayIndex}`;
}

export function buildColumnDrill(item, pool, random = Math.random) {
  const answers = item.xrays.map((_, index) => columnKey(item.id, index));
  const distractors = shuffled(pool.filter((other) => other.id !== item.id && other.xrays.length), random)
    .slice(0, 3)
    .map((other) => {
      const xrayIndex = Math.floor(random() * other.xrays.length);
      return { key: columnKey(other.id, xrayIndex), itemId: other.id, xrayIndex };
    });
  const choices = shuffled([
    ...answers.map((key, index) => ({ key, itemId: item.id, xrayIndex: index })),
    ...distractors,
  ], random);
  return { itemId: item.id, choices, answerKeys: answers };
}

export function gradeColumnSelection(answerKeys, selectedKeys) {
  const selected = [...selectedKeys];
  const answer = new Set(answerKeys);
  const picked = new Set(selected);
  const correct = answer.size > 0 && answer.size === picked.size && [...answer].every((key) => picked.has(key));
  return {
    correct,
    missed: [...answer].filter((key) => !picked.has(key)),
    extra: selected.filter((key) => !answer.has(key)),
  };
}

export function buildDrillQueue(items, { order = 'sequential', random = Math.random } = {}) {
  const ids = items.filter((item) => item.xrays.length > 0).map((item) => item.id);
  return order === 'shuffle' ? shuffled(ids, random) : ids;
}

export function clampDrillIndex(index, length) {
  if (!Number.isInteger(length) || length <= 0) return 0;
  const value = Number(index);
  if (!Number.isInteger(value)) return 0;
  return Math.min(Math.max(value, 0), length - 1);
}

export function jumpDrillIndex(position, length) {
  return clampDrillIndex(Number(position) - 1, length);
}

export function angleLabel(index, total) {
  if (total === 3) return ['正放', '直放', '斜放'][index] ?? `第 ${index + 1} 列`;
  return `第 ${index + 1} 列`;
}

export function buildImageExam(items, count, random = Math.random, optionItems = items) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('至少出 1 道题');
  const usable = items.filter((item) => item.xrays.length > 0);
  if (count > usable.length) throw new RangeError(`这个范围最多 ${usable.length} 道`);
  const categories = categoryOrder(optionItems.filter((item) => item.xrays.length > 0));
  if (categories.length < 2) throw new RangeError('至少要有 2 个类别才能考试');
  return shuffled(usable, random).slice(0, count).map((item) => ({
    itemId: item.id,
    category: item.category,
  }));
}

export function gradeImageExam(questions, answers) {
  const mistakes = [];
  const reviews = [];
  let correctCount = 0;
  questions.forEach((question, index) => {
    const selected = answers[String(index)] ?? null;
    const correct = selected === question.category;
    const review = { index, question, selected, correct };
    reviews.push(review);
    if (correct) correctCount += 1;
    else mistakes.push({ index, question, selected });
  });
  const totalCount = questions.length;
  return {
    correctCount,
    totalCount,
    accuracy: totalCount ? Math.round((correctCount / totalCount) * 1000) / 10 : 0,
    mistakes,
    reviews,
    corrects: reviews.filter((review) => review.correct),
  };
}

export const IMAGE_WRONG_SOURCE_LABELS = {
  exam: '图像考试',
  drill: '列位练习',
};

function isWrongSource(source) {
  return source === 'exam' || source === 'drill';
}

function normalizeWrongEntry(entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const sources = Array.isArray(entry.sources)
    ? [...new Set(entry.sources.filter(isWrongSource))]
    : [];
  const wrongCount = Number.isInteger(entry.wrongCount) && entry.wrongCount > 0 ? entry.wrongCount : 1;
  return { sources, wrongCount };
}

export function migrateImageWrongBook(parsed) {
  const book = {};
  const raw = parsed?.wrongBook;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [id, entry] of Object.entries(raw)) {
      if (typeof id !== 'string' || !id) continue;
      const normalized = normalizeWrongEntry(entry);
      if (normalized) book[id] = normalized;
    }
  }
  const drillWrongIds = Array.isArray(parsed?.drillWrongIds) ? parsed.drillWrongIds : [];
  for (const id of drillWrongIds) {
    if (typeof id !== 'string' || !id) continue;
    if (!book[id]) book[id] = { sources: ['drill'], wrongCount: 1 };
    else if (!book[id].sources.includes('drill')) book[id] = {
      ...book[id],
      sources: [...book[id].sources, 'drill'],
    };
  }
  return book;
}

export function recordImageWrong(book, itemId, source) {
  if (typeof itemId !== 'string' || !itemId) return { ...book };
  const next = { ...book };
  const current = next[itemId]
    ? { sources: [...next[itemId].sources], wrongCount: next[itemId].wrongCount }
    : { sources: [], wrongCount: 0 };
  if (isWrongSource(source) && !current.sources.includes(source)) current.sources.push(source);
  current.wrongCount += 1;
  next[itemId] = current;
  return next;
}

export function removeImageWrong(book, itemId) {
  const next = { ...book };
  delete next[itemId];
  return next;
}

export function imageWrongIds(book) {
  return Object.keys(book ?? {});
}

export function imageWrongSourceLabel(sources) {
  const labels = (sources ?? []).map((source) => IMAGE_WRONG_SOURCE_LABELS[source]).filter(Boolean);
  return labels.length ? labels.join('、') : '未记录来源';
}

export function filterExamReviews(report, filter = 'wrong') {
  const reviews = Array.isArray(report?.reviews) ? report.reviews : [];
  if (filter === 'correct') return reviews.filter((review) => review.correct);
  return reviews.filter((review) => !review.correct);
}

export function isCategoryExam(exam) {
  return Boolean(exam?.questions?.length)
    && exam.questions.every((question) => question?.itemId && question?.category && !question.optionIds);
}
