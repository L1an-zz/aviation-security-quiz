import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildColumnDrill, buildImageExam, filterItems, gradeColumnSelection, gradeImageExam,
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
