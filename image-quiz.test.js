import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  buildColumnDrill, buildImageExam, categoryOrder, filterItems, gradeColumnSelection, gradeImageExam,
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

test('column drill answer is exactly that item’s x-rays', () => {
  const drill = buildColumnDrill(bank[0], bank, () => 0.1);
  assert.deepEqual(drill.answerKeys, ['a:0', 'a:1']);
  assert.equal(gradeColumnSelection(drill.answerKeys, ['a:1', 'a:0']).correct, true);
  assert.equal(gradeColumnSelection(drill.answerKeys, ['a:0']).correct, false);
  assert.equal(gradeColumnSelection(drill.answerKeys, ['a:0', 'a:1', 'b:0']).correct, false);
});

test('exam uses one x-ray and six photos, without repeating the item', () => {
  const questions = buildImageExam(bank, 2, () => 0.2);
  assert.equal(questions.length, 2);
  assert.equal(new Set(questions.map((question) => question.itemId)).size, 2);
  for (const question of questions) {
    assert.equal(question.optionIds.length, 6);
    assert.equal(new Set(question.optionIds).size, 6);
    assert.ok(question.optionIds.includes(question.itemId));
    const source = bank.find((entry) => entry.id === question.itemId);
    assert.ok(question.xrayIndex >= 0 && question.xrayIndex < source.xrays.length);
  }
  const report = gradeImageExam(questions, { 0: questions[0].itemId, 1: 'missing' });
  assert.equal(report.correctCount, 1);
  assert.equal(report.mistakes.length, 1);
  assert.equal(report.mistakes[0].question, questions[1]);
});

test('exam rejects an empty paper and a range that is too small', () => {
  assert.throws(() => buildImageExam(bank, 0), RangeError);
  assert.throws(() => buildImageExam(bank.slice(0, 3), 2), RangeError);
});

test('category order places 管制器具 after weapons', () => {
  assert.deepEqual(
    categoryOrder([{ category: '其他' }, { category: '管制器具' }, { category: '枪支等武器' }]),
    ['枪支等武器', '管制器具', '其他'],
  );
});

test('image bank keeps the original items and adds 管制器具', () => {
  const source = readFileSync(new URL('./image-bank.js', import.meta.url), 'utf8');
  const items = JSON.parse(source.replace(/^window\.IMAGE_BANK=/, '').replace(/;?\s*$/, '')).items;
  assert.equal(items.length, 1012);
  assert.equal(new Set(items.map((item) => item.id)).size, items.length);
  assert.equal(items.filter((item) => item.category !== '管制器具').length, 680);
  const imported = items.filter((item) => item.category === '管制器具');
  assert.equal(imported.length, 332);
  assert.equal(imported[0].id, 'i0682');
  assert.equal(imported.at(-1).id, 'i1013');
  assert.deepEqual(categoryOrder(items).includes('管制器具'), true);
  assert.equal(imported.filter((item) => item.machine === '6550').length, 191);
  assert.equal(imported.filter((item) => item.machine === '8380').length, 141);
  assert.equal(imported.reduce((sum, item) => sum + item.xrays.length, 0), 1021);
  for (const item of items) {
    assert.ok(item.name && !item.name.includes('↑'));
    assert.equal(existsSync(new URL(`./${item.photo}`, import.meta.url)), true);
    assert.ok(item.xrays.length > 0);
    for (const xray of item.xrays) {
      assert.equal(existsSync(new URL(`./${xray}`, import.meta.url)), true);
    }
  }
});
