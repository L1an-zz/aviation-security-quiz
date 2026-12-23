import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStudyQueue, clampStudyIndex, filterExamReviews, gradeExam, jumpStudyIndex,
} from './quiz-core.js';

const questions = [
  { id: 's1', type: 'single', stem: '一', options: { A: '甲', B: '乙' }, answer: 'A', score: 1 },
  { id: 'm1', type: 'multi', stem: '二', options: { A: '甲', B: '乙', C: '丙' }, answer: 'AB', score: 2 },
  { id: 'j1', type: 'judge', stem: '三', options: { A: '正确', B: '错误' }, answer: 'B', score: 1 },
];

test('gradeExam keeps wrong and correct reviews for the end page', () => {
  const report = gradeExam(questions, { s1: ['A'], m1: ['A'], j1: [] });
  assert.equal(report.correctCount, 1);
  assert.equal(report.mistakes.length, 2);
  assert.equal(report.reviews.length, 3);
  assert.equal(report.corrects.length, 1);
  assert.equal(report.reviews[0].correct, true);
  assert.deepEqual(filterExamReviews(report, 'correct').map((review) => review.question.id), ['s1']);
  assert.deepEqual(filterExamReviews(report, 'wrong').map((review) => review.question.id), ['m1', 'j1']);
});

test('study queue stays sequential by default and can shuffle without repeats', () => {
  assert.deepEqual(buildStudyQueue(questions), ['s1', 'm1', 'j1']);
  const shuffled = buildStudyQueue(questions, { order: 'shuffle', random: () => 0.2 });
  assert.equal(shuffled.length, 3);
  assert.equal(new Set(shuffled).size, 3);
  assert.deepEqual([...shuffled].sort(), ['j1', 'm1', 's1']);
});

test('study slider jump maps 1-based position onto the queue', () => {
  assert.equal(jumpStudyIndex(1, 3), 0);
  assert.equal(jumpStudyIndex(3, 3), 2);
  assert.equal(jumpStudyIndex(99, 3), 2);
  assert.equal(clampStudyIndex(-1, 3), 0);
  assert.equal(clampStudyIndex(1, 0), 0);
});
