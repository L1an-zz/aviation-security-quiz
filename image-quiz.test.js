import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  angleLabel, buildColumnDrill, buildDrillQueue, buildImageExam, categoryOrder, clampDrillIndex,
  filterExamReviews, filterItems, gradeColumnSelection, gradeImageExam, imageWrongIds,
  imageWrongSourceLabel, isCategoryExam, jumpDrillIndex, migrateImageWrongBook, recordImageWrong,
  removeImageWrong,
} from './image-quiz.js';

function item(id, category, xrays = ['a.jpg']) {
  return { id, name: id, category, machine: '6550', photo: `${id}.jpg`, xrays };
}

const bank = [
  item('a', '工具', ['a1.jpg', 'a2.jpg']),
  item('b', '工具', ['b1.jpg']),
  item('c', '工具', ['c1.jpg']),
  item('d', '工具', ['d1.jpg']),
  item('e', '火种', ['e1.jpg']),
  item('f', '火种', ['f1.jpg']),
  item('g', '弹药', ['g1.jpg', 'g2.jpg', 'g3.jpg']),
];

test('filter keeps category and machine', () => {
  assert.deepEqual(filterItems(bank, { category: '工具' }).map((entry) => entry.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(filterItems(bank, { machine: '8380' }), []);
});

test('categoryOrder reads native categories and appends new ones', () => {
  assert.deepEqual(categoryOrder(bank), ['弹药', '工具', '火种']);
  const withControl = [...bank, item('z', '管制器具')];
  assert.deepEqual(categoryOrder(withControl), ['弹药', '管制器具', '工具', '火种']);
});

test('column drill answer is exactly that item’s x-rays', () => {
  const drill = buildColumnDrill(bank[0], bank, () => 0.1);
  assert.deepEqual(drill.answerKeys, ['a:0', 'a:1']);
  assert.equal(gradeColumnSelection(drill.answerKeys, ['a:1', 'a:0']).correct, true);
  assert.equal(gradeColumnSelection(drill.answerKeys, ['a:0']).correct, false);
  assert.equal(gradeColumnSelection(drill.answerKeys, ['a:0', 'a:1', 'b:0']).correct, false);
});

test('sequential drill queue keeps bank order without repeats', () => {
  const queue = buildDrillQueue(bank, { order: 'sequential' });
  assert.deepEqual(queue, ['a', 'b', 'c', 'd', 'e', 'f', 'g']);
  assert.equal(new Set(queue).size, queue.length);
});

test('shuffle drill queue is one non-repeating round', () => {
  const queue = buildDrillQueue(bank, { order: 'shuffle', random: () => 0.2 });
  assert.equal(queue.length, bank.length);
  assert.equal(new Set(queue).size, bank.length);
  assert.deepEqual([...queue].sort(), bank.map((entry) => entry.id).sort());
});

test('slider jump maps 1-based position onto the queue', () => {
  assert.equal(jumpDrillIndex(1, 7), 0);
  assert.equal(jumpDrillIndex(4, 7), 3);
  assert.equal(jumpDrillIndex(7, 7), 6);
  assert.equal(jumpDrillIndex(99, 7), 6);
  assert.equal(jumpDrillIndex(0, 7), 0);
  assert.equal(clampDrillIndex(-2, 7), 0);
  assert.equal(clampDrillIndex(3, 0), 0);
});

test('three x-rays are labeled as the training angles', () => {
  assert.equal(angleLabel(0, 3), '正放');
  assert.equal(angleLabel(1, 3), '直放');
  assert.equal(angleLabel(2, 3), '斜放');
  assert.equal(angleLabel(0, 2), '第 1 列');
  assert.equal(angleLabel(3, 4), '第 4 列');
});

test('exam asks for a category and keeps every item once', () => {
  const extra = [...bank, item('z', '管制器具', ['z1.jpg', 'z2.jpg', 'z3.jpg'])];
  const questions = buildImageExam(bank, 3, () => 0.2, extra);
  assert.equal(questions.length, 3);
  assert.equal(new Set(questions.map((question) => question.itemId)).size, 3);
  const options = categoryOrder(extra);
  assert.ok(options.includes('管制器具'));
  assert.equal(options.length, 4);
  for (const question of questions) {
    const source = bank.find((entry) => entry.id === question.itemId);
    assert.equal(question.category, source.category);
    assert.equal(question.optionIds, undefined);
    assert.equal(question.xrayIndex, undefined);
    assert.ok(source.xrays.length >= 1);
  }
  const report = gradeImageExam(questions, {
    0: questions[0].category,
    1: 'missing',
  });
  assert.equal(report.correctCount, 1);
  assert.equal(report.mistakes.length, 2);
  assert.equal(report.mistakes[0].question, questions[1]);
  assert.equal(report.mistakes[0].selected, 'missing');
  assert.equal(report.mistakes[1].selected, null);
  assert.equal(report.reviews.length, 3);
  assert.equal(report.corrects.length, 1);
  assert.equal(report.reviews[0].correct, true);
  assert.deepEqual(filterExamReviews(report, 'wrong').map((review) => review.index), [1, 2]);
  assert.deepEqual(filterExamReviews(report, 'correct').map((review) => review.index), [0]);
  assert.equal(isCategoryExam({ questions }), true);
  assert.equal(isCategoryExam({ questions: [{ itemId: 'a', xrayIndex: 0, optionIds: ['a'] }] }), false);
});

test('image wrong book migrates old drill mistakes and records exam plus drill sources', () => {
  const migrated = migrateImageWrongBook({ drillWrongIds: ['a', 'b'] });
  assert.deepEqual(imageWrongIds(migrated).sort(), ['a', 'b']);
  assert.deepEqual(migrated.a.sources, ['drill']);
  assert.equal(migrated.a.wrongCount, 1);

  let book = recordImageWrong(migrated, 'a', 'exam');
  assert.deepEqual(book.a.sources, ['drill', 'exam']);
  assert.equal(book.a.wrongCount, 2);
  book = recordImageWrong(book, 'c', 'exam');
  assert.equal(imageWrongSourceLabel(book.c.sources), '图像考试');
  book = removeImageWrong(book, 'b');
  assert.equal(book.b, undefined);
  assert.deepEqual(migrateImageWrongBook({ wrongBook: book, drillWrongIds: ['b'] }).b.sources, ['drill']);
});

test('exam rejects an empty paper, an oversized paper, and a single category', () => {
  assert.throws(() => buildImageExam(bank, 0), RangeError);
  assert.throws(() => buildImageExam(bank, 8), RangeError);
  assert.throws(() => buildImageExam(bank.filter((entry) => entry.category === '工具'), 2), RangeError);
});

test('category order places 管制器具 after weapons', () => {
  assert.deepEqual(
    categoryOrder([{ category: '其他' }, { category: '管制器具' }, { category: '枪支等武器' }]),
    ['枪支等武器', '管制器具', '其他'],
  );
});

test('category order places 爆炸品 before 高危爆炸品', () => {
  assert.deepEqual(
    categoryOrder([{ category: '其他' }, { category: '高危爆炸品' }, { category: '爆炸品' }, { category: '烟火制品' }]),
    ['烟火制品', '爆炸品', '高危爆炸品', '其他'],
  );
});

test('image bank keeps the original items and adds 管制器具 and 爆炸品', () => {
  const source = readFileSync(new URL('./image-bank.js', import.meta.url), 'utf8');
  const items = JSON.parse(source.replace(/^window\.IMAGE_BANK=/, '').replace(/;?\s*$/, '')).items;
  assert.equal(items.length, 1158);
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  assert.equal(items.filter((item) => item.category !== '管制器具' && item.category !== '爆炸品').length, 680);
  const imported = items.filter((item) => item.category === '管制器具');
  assert.equal(imported.length, 332);
  assert.equal(imported[0].id, 'i0682');
  assert.equal(imported.at(-1).id, 'i1013');
  assert.deepEqual(categoryOrder(items).includes('管制器具'), true);
  assert.equal(imported.filter((item) => item.machine === '6550').length, 191);
  assert.equal(imported.filter((item) => item.machine === '8380').length, 141);
  assert.equal(imported.reduce((sum, item) => sum + item.xrays.length, 0), 1021);
  const explosives = items.filter((item) => item.category === '爆炸品');
  assert.equal(explosives.length, 146);
  assert.equal(explosives[0].id, 'i1014');
  assert.equal(explosives.at(-1).id, 'i1159');
  assert.equal(explosives.filter((item) => item.machine === '6550').length, 70);
  assert.equal(explosives.filter((item) => item.machine === '8380').length, 76);
  assert.equal(explosives.reduce((sum, item) => sum + item.xrays.length, 0), 452);
  assert.equal(items.filter((item) => item.category === '高危爆炸品').length, 7);
  assert.deepEqual(categoryOrder(items).includes('爆炸品'), true);
  assert.ok(categoryOrder(items).indexOf('爆炸品') < categoryOrder(items).indexOf('高危爆炸品'));
  for (const item of items) {
    assert.ok(item.name && !item.name.includes('↑') && !item.name.includes('↓'));
    assert.equal(existsSync(new URL(`./${item.photo}`, import.meta.url)), true);
    assert.ok(item.xrays.length > 0);
    for (const xray of item.xrays) {
      assert.equal(existsSync(new URL(`./${xray}`, import.meta.url)), true);
    }
  }
});
