const CATEGORY_ORDER = ['弹药', '枪支等武器', '管制器具', '钝器', '锐器', '工具', '火种', '烟火制品', '危险物品', '高危爆炸品', '其他'];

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

export function buildImageExam(items, count, random = Math.random) {
  if (!Number.isInteger(count) || count < 1) throw new RangeError('至少出 1 道题');
  const usable = items.filter((item) => item.xrays.length > 0);
  if (count > usable.length) throw new RangeError(`这个范围最多 ${usable.length} 道`);
  const chosen = shuffled(usable, random).slice(0, count);
  return chosen.map((item) => {
    const sameCategory = usable.filter((other) => other.id !== item.id && other.category === item.category);
    const otherCategories = usable.filter((other) => other.id !== item.id && other.category !== item.category);
    const distractors = [...shuffled(sameCategory, random), ...shuffled(otherCategories, random)].slice(0, 5);
    if (distractors.length < 5) throw new RangeError('这个范围不足 6 件，无法组成选项');
    return {
      itemId: item.id,
      xrayIndex: Math.floor(random() * item.xrays.length),
      optionIds: shuffled([item.id, ...distractors.map((other) => other.id)], random),
    };
  });
}

export function gradeImageExam(questions, answers) {
  const mistakes = [];
  let correctCount = 0;
  questions.forEach((question, index) => {
    const selected = answers[String(index)] ?? null;
    if (selected === question.itemId) correctCount += 1;
    else mistakes.push({ index, question, selected });
  });
  const totalCount = questions.length;
  return {
    correctCount,
    totalCount,
    accuracy: totalCount ? Math.round((correctCount / totalCount) * 1000) / 10 : 0,
    mistakes,
  };
}
