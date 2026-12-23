import { initImageTraining } from './image-ui.js';
import {
  analyzeMistake, buildStudyQueue, clampStudyIndex, filterExamReviews, gradeExam, gradeQuestion,
  jumpStudyIndex, sampleExam,
} from './quiz-core.js';
import {
  clearState, clearTheoryWrongBook, loadState, recordExamResults, recordStudyResult,
  removeTheoryWrong, saveState, theoryWrongSourceLabel,
} from './storage.js';

const types = ['single', 'multi', 'judge'];
const typeLabels = { single: '单选题', multi: '多选题', judge: '判断题' };
let bank = { single: [], multi: [], judge: [] };
let allQuestions = [];
let questionById = new Map();
let theoryLoaded = false;
const scriptLoads = new Map();

function loadClassicScripts(urls, priority) {
  const key = urls.join('\n');
  if (scriptLoads.has(key)) return scriptLoads.get(key);
  const job = (async () => {
    const texts = await Promise.all(urls.map(async (url) => {
      const response = await fetch(url, { priority });
      if (!response.ok) throw new Error(url);
      return response.text();
    }));
    for (const text of texts) {
      const script = document.createElement('script');
      script.textContent = text;
      document.head.appendChild(script);
    }
  })();
  scriptLoads.set(key, job);
  return job;
}

function enableCache() {
  if (!('serviceWorker' in navigator)) return Promise.resolve();
  const ready = navigator.serviceWorker.register('./sw.js').then(() => navigator.serviceWorker.ready);
  const timeout = new Promise((resolve) => setTimeout(resolve, 1200));
  return Promise.race([ready, timeout]).catch(() => {});
}

const cacheReady = enableCache();
const imageBankReady = cacheReady
  .then(() => loadClassicScripts(['./image-bank.js'], 'high'))
  .then(() => window.IMAGE_BANK?.items ?? []);
const theoryReady = cacheReady
  .then(() => loadClassicScripts(['./questions-single.js', './questions-multi.js', './questions-judge.js'], 'low'))
  .then(() => {
    const next = window.QUESTION_BANK;
    if (!next?.single || !next.multi || !next.judge) throw new Error('question bank');
    bank = next;
    allQuestions = types.flatMap((type) => bank[type]);
    questionById = new Map(allQuestions.map((question) => [question.id, question]));
    theoryLoaded = true;
  });

function whenReady(ready, action) {
  return () => {
    const timer = setTimeout(() => showToast('正在读取题库…'), 280);
    ready.then(() => {
      clearTimeout(timer);
      action();
    }).catch(() => {
      clearTimeout(timer);
      showToast('题库读取失败，请刷新页面再试。');
    });
  };
}
let storage = null;
try {
  storage = window.localStorage;
} catch {
  // The quiz remains usable in memory when browser storage is unavailable.
}
let state = loadState(storage);
let studySession = null;
let lastReport = null;
let theoryReviewFilter = 'wrong';
let toastTimer = null;
let storageWarningShown = false;

const $ = (id) => document.getElementById(id);
const views = [...document.querySelectorAll('.view')];

function persist() {
  if (!saveState(storage, state) && !storageWarningShown) {
    storageWarningShown = true;
    showToast('当前浏览器无法保存记录，本次仍可继续答题。');
  }
}

function showToast(message) {
  const toast = $('toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

function showView(id) {
  for (const view of views) {
    const active = view.id === id;
    view.hidden = !active;
    view.classList.toggle('active', active);
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function answerText(question, answer) {
  if (!answer) return '未作答';
  return [...answer].map((letter) => `${letter}. ${question.options[letter] ?? ''}`).join('；');
}

function selectedLetters(container) {
  return [...container.querySelectorAll('input:checked')].map((input) => input.value);
}

function questionMarkup(question, selected = [], disabled = false) {
  const inputType = question.type === 'multi' ? 'checkbox' : 'radio';
  const options = Object.entries(question.options).map(([letter, text]) => `
    <label class="option" data-letter="${letter}">
      <input type="${inputType}" name="answer" value="${letter}" ${selected.includes(letter) ? 'checked' : ''} ${disabled ? 'disabled' : ''}>
      <span class="option-letter">${letter}</span>
      <span>${escapeHtml(text)}</span>
    </label>`).join('');
  return `
    <div class="question-meta">
      <span class="type-badge">${typeLabels[question.type]}</span>
      <span class="question-number">原题号 ${escapeHtml(String(question.number))}</span>
    </div>
    <div class="question-stem">${escapeHtml(question.stem)}</div>
    <div class="options">${options}</div>`;
}

function escapeHtml(value) {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]);
}

function bankCounts() {
  return {
    all: allQuestions.length,
    single: bank.single.length,
    multi: bank.multi.length,
    judge: bank.judge.length,
  };
}

function updateBankLimits() {
  const counts = bankCounts();
  $('stat-total').textContent = counts.all;
  $('stat-single').textContent = counts.single;
  $('stat-multi').textContent = counts.multi;
  $('stat-judge').textContent = counts.judge;
  $('hero-total').textContent = counts.all;
  const optionLabels = {
    all: `全部题型（${counts.all} 题）`,
    single: `单选题（${counts.single} 题）`,
    multi: `多选题（${counts.multi} 题）`,
    judge: `判断题（${counts.judge} 题）`,
  };
  for (const option of $('study-filter-select').options) {
    if (optionLabels[option.value]) option.textContent = optionLabels[option.value];
  }
  for (const type of types) {
    const input = $('exam-' + type + '-count');
    const available = counts[type];
    input.max = String(available);
    const requested = Number(state.settings[type]);
    input.value = String(Math.min(Number.isFinite(requested) ? requested : 0, available));
  }
}

function readExamCounts() {
  const counts = bankCounts();
  return Object.fromEntries(types.map((type) => {
    const input = $('exam-' + type + '-count');
    const available = counts[type];
    input.max = String(available);
    const raw = Number(input.value);
    if (!Number.isInteger(raw) || raw < 0) return [type, raw];
    const count = Math.min(raw, available);
    if (count !== raw) input.value = String(count);
    return [type, count];
  }));
}

function updateHome() {
  if (theoryLoaded) updateBankLimits();
  $('wrong-count').textContent = state.wrongIds.length;
  $('wrong-study-button').disabled = state.wrongIds.length === 0;
  $('clear-theory-wrong-button').disabled = state.wrongIds.length === 0;
  $('resume-exam-button').hidden = !state.exam;
  if (!theoryLoaded) return;
  $('study-filter-select').value = state.study.filter === 'wrong' ? 'all' : state.study.filter;
  $('study-order-select').value = state.study.order === 'shuffle' ? 'shuffle' : 'sequential';
  const studyFilter = state.study.filter;
  const studyQuestions = questionsForStudy(studyFilter);
  const activeIndex = state.study.active?.filter === studyFilter
    ? studyQuestions.findIndex((question) => question.id === state.study.active.questionId) : -1;
  const savedIndex = Math.min(Number(state.study.positions[studyFilter] ?? 0), Math.max(studyQuestions.length - 1, 0));
  const studyIndex = activeIndex >= 0 ? activeIndex : savedIndex;
  const learnedCount = Object.keys(state.study.results).length;
  const studyLabel = studyFilter === 'all' ? '全部题型' : studyFilter === 'wrong' ? '错题' : typeLabels[studyFilter];
  $('study-summary-text').textContent = !learnedCount
    ? '尚未开始学习。'
    : studyQuestions.length
      ? `学习进度：${studyLabel}第 ${studyIndex + 1}/${studyQuestions.length} 题，已有 ${learnedCount} 道答题记录。`
      : `已有 ${learnedCount} 道答题记录，当前没有累计错题。`;
  $('last-result-text').textContent = state.lastExam
    ? `最近一次：${state.lastExam.correctCount}/${state.lastExam.totalCount} 题正确，正确率 ${state.lastExam.accuracy}%。累计错题 ${state.wrongIds.length} 道。`
    : `还没有考试记录。当前累计错题 ${state.wrongIds.length} 道。`;
}

function goHome() {
  updateHome();
  imageTraining.refreshHome();
  showView('home-view');
}

function questionsForStudy(filter) {
  if (filter === 'all') return allQuestions;
  if (filter === 'wrong') return state.wrongIds.map((id) => questionById.get(id)).filter(Boolean);
  return bank[filter] ?? [];
}

function queueMatchesQuestions(ids, questions) {
  if (!Array.isArray(ids) || ids.length !== questions.length) return false;
  const wanted = new Set(questions.map((question) => question.id));
  return ids.every((id) => wanted.has(id));
}

function orderedStudyQuestions(filter, sourceQuestions, { resume = false, reshuffle = false } = {}) {
  const order = state.study.order === 'shuffle' ? 'shuffle' : 'sequential';
  if (order !== 'shuffle') {
    state.study.ids = sourceQuestions.map((question) => question.id);
    return sourceQuestions;
  }
  if (resume && !reshuffle && queueMatchesQuestions(state.study.ids, sourceQuestions)) {
    return state.study.ids.map((id) => questionById.get(id)).filter(Boolean);
  }
  state.study.ids = buildStudyQueue(sourceQuestions, { order: 'shuffle' });
  return state.study.ids.map((id) => questionById.get(id)).filter(Boolean);
}

function startStudy(filter, ids = null, resume = false) {
  if (!resume) {
    state.study.order = $('study-order-select').value === 'shuffle' ? 'shuffle' : 'sequential';
  }
  const sourceQuestions = ids ? ids.map((id) => questionById.get(id)).filter(Boolean) : questionsForStudy(filter);
  const questions = ids
    ? sourceQuestions
    : orderedStudyQuestions(filter, sourceQuestions, { resume });
  if (!questions.length) {
    showToast(filter === 'wrong' ? '当前没有错题，继续保持。' : '该范围没有可学习的题目。');
    return;
  }
  state.study.filter = filter;
  let index = 0;
  if (resume) {
    const activeId = state.study.active?.filter === filter ? state.study.active.questionId : null;
    const activeIndex = activeId ? questions.findIndex((question) => question.id === activeId) : -1;
    const savedIndex = filter === 'wrong' ? 0 : Number(state.study.positions[filter] ?? 0);
    index = activeIndex >= 0 ? activeIndex : clampStudyIndex(savedIndex, questions.length);
  } else {
    state.study.positions[filter] = 0;
    state.study.active = null;
  }
  studySession = { questions, filter, index, checked: false, scopedIds: ids };
  persist();
  renderStudy();
  showView('study-view');
}

function renderStudy() {
  const { questions, index } = studySession;
  const question = questions[index];
  $('study-title').textContent = studySession.filter === 'wrong' ? '错题学习' : `${typeLabels[question.type]}学习`;
  $('study-progress-text').textContent = `第 ${index + 1} / 共 ${questions.length} 题`;
  $('study-progress-bar').style.width = `${((index + 1) / questions.length) * 100}%`;
  $('study-order').value = state.study.order === 'shuffle' ? 'shuffle' : 'sequential';
  $('study-order-select').value = $('study-order').value;
  const slider = $('study-slider');
  slider.min = '1';
  slider.max = String(questions.length);
  slider.value = String(index + 1);
  const active = state.study.active?.filter === studySession.filter
    && state.study.active.questionId === question.id ? state.study.active : null;
  const selected = active?.selected ?? [];
  const sourceNote = studySession.filter === 'wrong'
    ? `<p class="wrong-meta"><span>来源：${escapeHtml(theoryWrongSourceLabel(state.wrongBook?.[question.id]?.sources))}</span><span>错题次数 ${state.wrongBook?.[question.id]?.wrongCount ?? 1}</span></p>`
    : '';
  $('study-question-card').innerHTML = `${sourceNote}${questionMarkup(question, selected, Boolean(active?.checked))}`;
  $('study-feedback').hidden = true;
  $('study-feedback').className = 'feedback';
  $('study-prev-button').disabled = index === 0;
  $('study-next-button').disabled = !active?.checked;
  $('study-next-button').textContent = index === questions.length - 1 ? '完成学习' : '下一题';
  $('study-remove-wrong-button').hidden = studySession.filter !== 'wrong';
  studySession.checked = Boolean(active?.checked);
  if (studySession.checked) showStudyFeedback(question, selected);
  else for (const input of $('study-question-card').querySelectorAll('input')) input.addEventListener('change', saveCurrentStudyAnswer);
}

function saveCurrentStudyAnswer() {
  const question = studySession.questions[studySession.index];
  state.study.active = {
    filter: studySession.filter,
    questionId: question.id,
    selected: selectedLetters($('study-question-card')),
    checked: false,
  };
  persist();
}

function showStudyFeedback(question, selected) {
  const result = gradeQuestion(question, selected);
  const analysis = analyzeMistake(question, selected);
  const feedback = $('study-feedback');
  feedback.hidden = false;
  feedback.classList.toggle('incorrect', !result.correct);
  feedback.innerHTML = result.correct
    ? `<strong>回答正确</strong><span>正确答案：${escapeHtml(answerText(question, result.correctAnswer))}</span>`
    : `<strong>${mistakeLabel(analysis.kind)}</strong><span>你的答案：${escapeHtml(answerText(question, result.selected))}<br>正确答案：${escapeHtml(answerText(question, result.correctAnswer))}</span>`;
  markOptions($('study-question-card'), result.correctAnswer, result.selected);
}

function checkStudyAnswer() {
  if (studySession.checked) return;
  const question = studySession.questions[studySession.index];
  const selected = selectedLetters($('study-question-card'));
  if (!selected.length) {
    showToast('请先选择答案。');
    return;
  }
  const result = gradeQuestion(question, selected);
  state = recordStudyResult(state, { questionId: question.id, correct: result.correct });
  state.study.active = { filter: studySession.filter, questionId: question.id, selected, checked: true };
  persist();
  studySession.checked = true;
  showStudyFeedback(question, selected);
  for (const input of $('study-question-card').querySelectorAll('input')) input.disabled = true;
  $('study-next-button').disabled = false;
}

function markOptions(container, correctAnswer, selected) {
  for (const option of container.querySelectorAll('.option')) {
    const letter = option.dataset.letter;
    option.classList.toggle('correct-option', correctAnswer.includes(letter));
    option.classList.toggle('wrong-option', selected.includes(letter) && !correctAnswer.includes(letter));
  }
}

function jumpStudy(index) {
  if (!studySession?.questions.length) return;
  if (!studySession.checked) saveCurrentStudyAnswer();
  studySession.index = clampStudyIndex(index, studySession.questions.length);
  state.study.positions[studySession.filter] = studySession.index;
  state.study.active = null;
  persist();
  renderStudy();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function moveStudy(delta) {
  const nextIndex = studySession.index + delta;
  if (nextIndex >= studySession.questions.length) {
    state.study.positions[studySession.filter] = 0;
    state.study.active = null;
    persist();
    showToast('本轮学习已完成。');
    goHome();
    return;
  }
  jumpStudy(Math.max(0, nextIndex));
}

function changeStudyOrder() {
  if (!studySession) return;
  const currentId = studySession.questions[studySession.index]?.id;
  state.study.order = $('study-order').value === 'shuffle' ? 'shuffle' : 'sequential';
  $('study-order-select').value = state.study.order;
  const sourceQuestions = studySession.scopedIds
    ? studySession.scopedIds.map((id) => questionById.get(id)).filter(Boolean)
    : questionsForStudy(studySession.filter);
  studySession.questions = studySession.scopedIds && state.study.order !== 'shuffle'
    ? sourceQuestions
    : orderedStudyQuestions(studySession.filter, sourceQuestions, { reshuffle: state.study.order === 'shuffle' });
  const nextIndex = studySession.questions.findIndex((question) => question.id === currentId);
  studySession.index = nextIndex >= 0 ? nextIndex : 0;
  state.study.positions[studySession.filter] = studySession.index;
  state.study.active = null;
  persist();
  renderStudy();
}

function startExam() {
  const counts = readExamCounts();
  try {
    const questions = sampleExam(bank, counts);
    state.settings = counts;
    state.exam = { questionIds: questions.map((question) => question.id), index: 0, answers: {} };
    persist();
    renderExam();
    showView('exam-view');
  } catch (error) {
    showToast(error.message);
  }
}

function resumeExam() {
  if (!state.exam) return;
  state.exam.questionIds = state.exam.questionIds.filter((id) => questionById.has(id));
  if (!state.exam.questionIds.length) {
    state.exam = null;
    persist();
    updateHome();
    showToast('未完成考试无法恢复，请重新组卷。');
    return;
  }
  state.exam.index = Math.min(state.exam.index, state.exam.questionIds.length - 1);
  renderExam();
  showView('exam-view');
}

function currentExamQuestion() {
  return questionById.get(state.exam.questionIds[state.exam.index]);
}

function renderExam() {
  const question = currentExamQuestion();
  const total = state.exam.questionIds.length;
  const selected = state.exam.answers[question.id] ?? [];
  $('exam-progress-text').textContent = `第 ${state.exam.index + 1} 题 / 共 ${total} 题`;
  $('exam-progress-bar').style.width = `${((state.exam.index + 1) / total) * 100}%`;
  $('exam-question-card').innerHTML = questionMarkup(question, selected);
  $('exam-prev-button').disabled = state.exam.index === 0;
  const atEnd = state.exam.index === total - 1;
  $('exam-next-button').hidden = atEnd;
  $('submit-exam-button').hidden = !atEnd;
  updateExamAnswered();
  for (const input of $('exam-question-card').querySelectorAll('input')) input.addEventListener('change', saveCurrentExamAnswer);
}

function saveCurrentExamAnswer() {
  const question = currentExamQuestion();
  state.exam.answers[question.id] = selectedLetters($('exam-question-card'));
  persist();
  updateExamAnswered();
}

function updateExamAnswered() {
  const answered = Object.values(state.exam.answers).filter((answer) => answer?.length).length;
  $('exam-answered-text').textContent = `已答 ${answered}/${state.exam.questionIds.length}`;
}

function moveExam(delta) {
  saveCurrentExamAnswer();
  state.exam.index = Math.min(Math.max(state.exam.index + delta, 0), state.exam.questionIds.length - 1);
  persist();
  renderExam();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function submitExam() {
  saveCurrentExamAnswer();
  const questions = state.exam.questionIds.map((id) => questionById.get(id)).filter(Boolean);
  const unanswered = questions.filter((question) => !(state.exam.answers[question.id] ?? []).length).length;
  if (unanswered && !window.confirm(`还有 ${unanswered} 道题未作答，确定交卷吗？`)) return;
  lastReport = gradeExam(questions, state.exam.answers);
  theoryReviewFilter = 'wrong';
  setTheoryReviewFilter('wrong');
  const mistakeIds = new Set(lastReport.mistakes.map((mistake) => mistake.question.id));
  state = recordExamResults(state, questions.map((question) => ({
    questionId: question.id,
    correct: !mistakeIds.has(question.id),
  })));
  state.lastExam = {
    correctCount: lastReport.correctCount,
    totalCount: lastReport.totalCount,
    score: lastReport.score,
    maxScore: lastReport.maxScore,
    accuracy: lastReport.accuracy,
    mistakeIds: lastReport.mistakes.map((mistake) => mistake.question.id),
    questionIds: questions.map((question) => question.id),
    answers: { ...state.exam.answers },
  };
  state.exam = null;
  persist();
  renderResults(lastReport);
  showView('results-view');
}

function mistakeLabel(kind) {
  return ({
    unanswered: '未作答', wrong: '选择错误', missed: '存在漏选', extra: '存在多选', 'missed-and-extra': '既有漏选，也有错选',
  })[kind] ?? '答案不正确';
}

function setTheoryReviewFilter(filter) {
  theoryReviewFilter = filter === 'correct' ? 'correct' : 'wrong';
  $('theory-review-wrong').classList.toggle('active', theoryReviewFilter === 'wrong');
  $('theory-review-correct').classList.toggle('active', theoryReviewFilter === 'correct');
  $('theory-review-wrong').setAttribute('aria-selected', String(theoryReviewFilter === 'wrong'));
  $('theory-review-correct').setAttribute('aria-selected', String(theoryReviewFilter === 'correct'));
  if (lastReport) renderResults(lastReport);
}

function renderResults(report) {
  $('result-accuracy').textContent = `${report.accuracy}%`;
  $('result-summary').textContent = `答对 ${report.correctCount}/${report.totalCount} 题，得分 ${report.score}/${report.maxScore}。`;
  $('result-type-grid').innerHTML = types.map((type) => {
    const summary = report.byType[type];
    return `<article><strong>${summary.accuracy}%</strong><span>${typeLabels[type]} · ${summary.correctCount}/${summary.totalCount}</span></article>`;
  }).join('');
  const reviews = filterExamReviews(report, theoryReviewFilter);
  const showingCorrect = theoryReviewFilter === 'correct';
  $('result-review-eyebrow').textContent = showingCorrect ? '正确题目回查' : '错题回查';
  $('result-review-heading').textContent = showingCorrect ? '对照题干、选项和答案' : '逐题核对';
  $('result-mistake-count').textContent = showingCorrect ? `${reviews.length} 道正确题` : `${reviews.length} 道错题`;
  $('review-result-mistakes-button').disabled = report.mistakes.length === 0;
  if (!reviews.length) {
    $('results-container').innerHTML = showingCorrect
      ? '<div class="empty-state"><strong>本次暂无答对题目</strong><p>可以先回看错题，或重新组卷继续巩固。</p></div>'
      : '<div class="empty-state"><strong>本次全部答对，没有错题</strong><p>可以切换到正确题目回查，或重新组卷继续巩固。</p></div>';
    return;
  }
  $('results-container').innerHTML = reviews.map((review, index) => reviewMarkup(review, index)).join('');
}

function reviewMarkup(review, index) {
  const question = review.question;
  const options = Object.entries(question.options).map(([letter, text]) => `<li><strong>${letter}.</strong> ${escapeHtml(text)}</li>`).join('');
  const explanation = question.explanation || question.analysis || question.parse;
  const status = review.correct ? 'correct' : 'wrong';
  return `<article class="mistake-card is-${status}">
    <span class="type-badge">${typeLabels[question.type]} · ${review.correct ? '回答正确' : mistakeLabel(review.kind)}</span>
    <span class="status-pill ${status}">${review.correct ? '正确' : '错误'}</span>
    <h4>${index + 1}. ${escapeHtml(question.stem)}</h4>
    <div class="answer-compare">
      <div class="answer-box ${review.correct ? 'correct' : 'wrong'}"><strong>你的答案</strong><br>${escapeHtml(answerText(question, review.selected))}</div>
      <div class="answer-box correct"><strong>正确答案</strong><br>${escapeHtml(answerText(question, review.correctAnswer))}</div>
    </div>
    <ul class="mistake-options">${options}</ul>
    ${explanation ? `<div class="explain-box"><strong>解析</strong><p>${escapeHtml(String(explanation))}</p></div>` : ''}
  </article>`;
}

function clearRecords() {
  if (!window.confirm('确定清空当前浏览器中的理论题进度、图像训练进度和考试记录吗？')) return;
  state = clearState(storage);
  studySession = null;
  lastReport = null;
  imageTraining.clearRecords();
  updateHome();
  showToast('本机记录已清空。');
}

$('home-button').addEventListener('click', goHome);
for (const button of document.querySelectorAll('[data-action="exit-home"]')) button.addEventListener('click', goHome);
$('study-mode-button').addEventListener('click', whenReady(theoryReady, () => startStudy($('study-filter-select').value)));
$('continue-study-button').addEventListener('click', whenReady(theoryReady, () => startStudy(state.study.filter, null, true)));
$('wrong-study-button').addEventListener('click', whenReady(theoryReady, () => startStudy('wrong')));
$('clear-theory-wrong-button').addEventListener('click', () => {
  if (!state.wrongIds.length) return;
  if (!window.confirm('确定清空理论错题本吗？学习和考试记录会保留。')) return;
  state = clearTheoryWrongBook(state);
  persist();
  updateHome();
  showToast('理论错题本已清空。');
});
$('study-check-button').addEventListener('click', checkStudyAnswer);
$('study-remove-wrong-button').addEventListener('click', () => {
  if (studySession?.filter !== 'wrong') return;
  const question = studySession.questions[studySession.index];
  if (!question) return;
  state = removeTheoryWrong(state, question.id);
  persist();
  studySession.questions = studySession.questions.filter((entry) => entry.id !== question.id);
  if (studySession.scopedIds) studySession.scopedIds = studySession.scopedIds.filter((id) => id !== question.id);
  if (!studySession.questions.length) {
    showToast('这道题已移出错题本。当前没有剩余错题。');
    goHome();
    return;
  }
  studySession.index = Math.min(studySession.index, studySession.questions.length - 1);
  state.study.active = null;
  persist();
  renderStudy();
  showToast('已移出错题本。');
});
$('study-prev-button').addEventListener('click', () => moveStudy(-1));
$('study-next-button').addEventListener('click', () => moveStudy(1));
$('study-slider').addEventListener('input', () => {
  const total = studySession?.questions.length || 1;
  $('study-progress-text').textContent = `第 ${$('study-slider').value} / 共 ${total} 题`;
});
$('study-slider').addEventListener('change', () => {
  jumpStudy(jumpStudyIndex($('study-slider').value, studySession?.questions.length ?? 0));
});
$('study-order').addEventListener('change', changeStudyOrder);
$('study-order-select').addEventListener('change', () => {
  state.study.order = $('study-order-select').value === 'shuffle' ? 'shuffle' : 'sequential';
  persist();
});
$('theory-review-wrong').addEventListener('click', () => setTheoryReviewFilter('wrong'));
$('theory-review-correct').addEventListener('click', () => setTheoryReviewFilter('correct'));
$('exam-mode-button').addEventListener('click', whenReady(theoryReady, startExam));
$('resume-exam-button').addEventListener('click', whenReady(theoryReady, resumeExam));
$('exam-prev-button').addEventListener('click', () => moveExam(-1));
$('exam-next-button').addEventListener('click', () => moveExam(1));
$('submit-exam-button').addEventListener('click', submitExam);
$('clear-records-button').addEventListener('click', clearRecords);
$('restart-exam-button').addEventListener('click', goHome);
$('review-result-mistakes-button').addEventListener('click', whenReady(theoryReady, () => {
  const ids = lastReport?.mistakes.map((mistake) => mistake.question.id) ?? state.lastExam?.mistakeIds ?? [];
  state.study.positions.wrong = 0;
  startStudy('wrong', ids);
}));

const imageTraining = initImageTraining({ storage, showToast, showView, bankPromise: imageBankReady });
updateHome();
theoryReady.then(() => updateHome()).catch(() => showToast('题库读取失败，请刷新页面再试。'));

