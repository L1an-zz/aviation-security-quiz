import {
  angleLabel, buildColumnDrill, buildDrillQueue, buildImageExam, categoryOrder, clampDrillIndex,
  filterItems, gradeColumnSelection, gradeImageExam, isCategoryExam, jumpDrillIndex,
} from './image-quiz.js';

const STORAGE_KEY = 'securityImageQuizStateV1';
const warmed = new Set();

function warm(src) {
  if (!src || warmed.has(src)) return;
  warmed.add(src);
  const image = new Image();
  image.decoding = 'async';
  image.src = src;
}

function warmItem(item) {
  if (!item) return;
  warm(item.photo);
  for (const src of item.xrays) warm(src);
}

function afterImages(root, action) {
  const images = [...root.querySelectorAll('img')].filter((img) => img.getAttribute('loading') !== 'lazy');
  Promise.all(images.map((img) => {
    if (img.complete) return null;
    return new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
      if (img.complete) resolve();
    });
  })).then(action);
}

function createDefaultState() {
  return {
    version: 1,
    study: { category: 'all', machine: 'all', index: 0, hideName: false },
    drill: { category: 'all', machine: 'all', index: 0, order: 'sequential', ids: [] },
    drillWrongIds: [],
    exam: null,
    lastExam: null,
  };
}

function loadState(storage) {
  try {
    const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || 'null');
    if (!parsed || parsed.version !== 1) return createDefaultState();
    const defaults = createDefaultState();
    return {
      ...defaults,
      ...parsed,
      study: { ...defaults.study, ...(parsed.study || {}) },
      drill: { ...defaults.drill, ...(parsed.drill || {}), ids: Array.isArray(parsed.drill?.ids) ? parsed.drill.ids : [] },
      drillWrongIds: Array.isArray(parsed.drillWrongIds) ? parsed.drillWrongIds : [],
      exam: isCategoryExam(parsed.exam) ? parsed.exam : null,
    };
  } catch {
    return createDefaultState();
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]);
}

function xrayFigures(item, { zoomable = false, lazy = false } = {}) {
  return item.xrays.map((src, index) => `
    <figure class="shot">
      <img decoding="async" ${lazy ? 'loading="lazy"' : ''} class="${zoomable ? 'zoomable' : ''}" src="${escapeHtml(src)}" alt="${escapeHtml(angleLabel(index, item.xrays.length))} X 光">
      <figcaption>${escapeHtml(angleLabel(index, item.xrays.length))}</figcaption>
    </figure>`).join('');
}

export function initImageTraining({ storage, showToast, showView, bankPromise }) {
  const $ = (id) => document.getElementById(id);
  let state = loadState(storage);
  let bank = [];
  let byId = new Map();
  let studyItems = [];
  let drill = null;
  let upcoming = null;
  let drillPool = [];
  let drillQueue = [];
  let lastReport = null;
  const drillCache = new Map();

  function whenBankReady(action) {
    return () => {
      const timer = setTimeout(() => showToast('正在读取图像库…'), 280);
      bankPromise.then(() => {
        clearTimeout(timer);
        action();
      }).catch(() => {
        clearTimeout(timer);
        showToast('图像库读取失败，请刷新页面再试。');
      });
    };
  }

  function persist() {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      showToast('当前浏览器无法保存图像训练记录，本次仍可继续。');
    }
  }

  function fillCategorySelect(select, selected) {
    const options = ['<option value="all">全部类别</option>']
      .concat(categoryOrder(bank).map((category) => `<option value="${escapeHtml(category)}">${escapeHtml(category)}</option>`));
    select.innerHTML = options.join('');
    select.value = [...select.options].some((option) => option.value === selected) ? selected : 'all';
  }

  function studyScope() {
    return {
      category: $('image-study-category').value,
      machine: $('image-study-machine').value,
    };
  }

  function examScope() {
    return {
      category: 'all',
      machine: $('image-exam-machine').value,
    };
  }

  function examCategories() {
    return categoryOrder(bank);
  }

  function refreshHome() {
    if (!bank.length) return;
    const counts = new Set(bank.map((item) => item.category));
    const xrays = bank.reduce((sum, item) => sum + item.xrays.length, 0);
    $('image-stat-line').textContent = `${bank.length} 件 · ${counts.size} 类 · ${xrays} 张 X 光`;
    if (!$('image-study-category').options.length) {
      fillCategorySelect($('image-study-category'), state.study.category);
      $('image-study-machine').value = state.study.machine;
    }
    const scoped = filterItems(bank, studyScope());
    const learned = Math.min(state.study.index, scoped.length);
    const drillAt = Math.min(state.drill.index + 1, Math.max(scoped.length, 1));
    $('image-study-summary').textContent = scoped.length
      ? `当前范围 ${scoped.length} 件。上次看到第 ${learned + 1} 件。列位练习停在第 ${drillAt} 件。列位错题 ${state.drillWrongIds.length} 件。`
      : '这个范围没有可学习的物品。';
    $('image-exam-summary').textContent = state.lastExam
      ? `最近一次：${state.lastExam.correctCount}/${state.lastExam.totalCount} 题正确，正确率 ${state.lastExam.accuracy}%。`
      : '还没有图像考试记录。';
    $('image-resume-exam-button').hidden = !state.exam;
    const available = filterItems(bank, examScope()).length;
    const input = $('image-exam-count');
    input.max = String(Math.max(available, 1));
    if (Number(input.value) > available && available > 0) input.value = String(Math.min(20, available));
  }

  function startStudy(resume) {
    if (resume) {
      $('image-study-category').value = state.study.category;
      $('image-study-machine').value = state.study.machine;
    }
    studyItems = filterItems(bank, studyScope());
    if (!studyItems.length) {
      showToast('这个范围没有可学习的物品。');
      return;
    }
    state.study.category = $('image-study-category').value;
    state.study.machine = $('image-study-machine').value;
    if (!resume) state.study.index = 0;
    state.study.index = Math.min(Math.max(state.study.index, 0), studyItems.length - 1);
    persist();
    renderStudy();
    showView('image-study-view');
  }

  function renderStudy() {
    const item = studyItems[state.study.index];
    $('image-study-title').textContent = `${item.category} · ${item.machine}`;
    $('image-study-progress-text').textContent = `第 ${state.study.index + 1} 件 / 共 ${studyItems.length} 件`;
    $('image-study-progress-bar').style.width = `${((state.study.index + 1) / studyItems.length) * 100}%`;
    $('image-study-card').innerHTML = `
      <div class="question-meta">
        <span class="type-badge">${escapeHtml(item.category)}</span>
        <span class="question-number">CMEX-${escapeHtml(item.machine)}</span>
      </div>
      <h3 class="item-name ${state.study.hideName ? 'is-hidden' : ''}">${escapeHtml(item.name)}</h3>
      <div class="shot-layout">
        <figure class="shot photo-shot">
          <img decoding="async" class="zoomable" src="${escapeHtml(item.photo)}" alt="${escapeHtml(item.name)} 实物原图">
          <figcaption>实物原图</figcaption>
        </figure>
        <div class="xray-row">${xrayFigures(item, { zoomable: true })}</div>
      </div>`;
    $('image-study-prev').disabled = state.study.index === 0;
    $('image-hide-name').textContent = state.study.hideName ? '显示名称' : '盖住名称';
    $('image-study-next').textContent = state.study.index === studyItems.length - 1 ? '完成本轮' : '下一件';
    const nextItem = studyItems[state.study.index + 1];
    afterImages($('image-study-card'), () => warmItem(nextItem));
  }

  function moveStudy(delta) {
    const next = state.study.index + delta;
    if (next >= studyItems.length) {
      state.study.index = 0;
      persist();
      showToast('这一轮已经看完，从头再看一遍。');
      showView('home-view');
      refreshHome();
      return;
    }
    state.study.index = Math.max(0, next);
    persist();
    renderStudy();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function currentDrillItem() {
    return byId.get(drillQueue[state.drill.index]);
  }

  function queueMatchesPool(ids, pool) {
    if (ids.length !== pool.length) return false;
    const wanted = new Set(pool.map((item) => item.id));
    return ids.every((id) => wanted.has(id));
  }

  function rebuildDrillQueue({ reshuffle = false } = {}) {
    drillPool = filterItems(bank, { category: state.drill.category, machine: state.drill.machine });
    const sequential = drillPool.map((item) => item.id);
    if (state.drill.order === 'shuffle') {
      if (reshuffle || !queueMatchesPool(state.drill.ids, drillPool)) {
        state.drill.ids = buildDrillQueue(drillPool, { order: 'shuffle' });
      }
    } else {
      state.drill.ids = sequential;
    }
    drillQueue = state.drill.ids.filter((id) => byId.has(id));
    state.drill.index = clampDrillIndex(state.drill.index, drillQueue.length);
  }

  function startDrill() {
    drillPool = filterItems(bank, studyScope());
    if (drillPool.length < 2) {
      showToast('这个范围至少要有 2 件，才能做列位练习。');
      return;
    }
    const scope = studyScope();
    const sameScope = state.drill.category === scope.category && state.drill.machine === scope.machine;
    state.study.category = scope.category;
    state.study.machine = scope.machine;
    state.drill.category = scope.category;
    state.drill.machine = scope.machine;
    if (!sameScope) state.drill.index = 0;
    rebuildDrillQueue();
    persist();
    showCurrentDrill();
    showView('image-drill-view');
  }

  function makeDrill(item) {
    const cached = drillCache.get(item.id);
    if (cached) return { ...cached, selected: [...cached.selected] };
    return { ...buildColumnDrill(item, drillPool), checked: false, selected: [] };
  }

  function warmDrill(next) {
    if (!next) return;
    const item = byId.get(next.itemId);
    if (item) warm(item.photo);
    for (const choice of next.choices) {
      const owner = byId.get(choice.itemId);
      if (owner) warm(owner.xrays[choice.xrayIndex]);
    }
  }

  function showCurrentDrill() {
    const item = currentDrillItem();
    if (!item) return;
    drill = makeDrill(item);
    const nextId = drillQueue[state.drill.index + 1];
    upcoming = nextId ? makeDrill(byId.get(nextId)) : null;
    renderDrill();
    const prepared = upcoming;
    afterImages($('image-drill-card'), () => warmDrill(prepared));
  }

  function renderDrillProgress() {
    const total = drillQueue.length;
    const position = state.drill.index + 1;
    $('image-drill-progress-text').textContent = `第 ${position} / 共 ${total} 件`;
    $('image-drill-progress-bar').style.width = `${(position / total) * 100}%`;
    const slider = $('image-drill-slider');
    slider.min = '1';
    slider.max = String(total);
    slider.value = String(position);
    $('image-drill-order').value = state.drill.order;
    $('image-drill-prev').disabled = state.drill.index === 0;
    $('image-drill-next').textContent = state.drill.index === total - 1 ? '完成本轮' : '下一件';
  }

  function renderDrill() {
    $('image-drill-feedback').hidden = !drill.checked;
    const item = byId.get(drill.itemId);
    renderDrillProgress();
    const choices = drill.choices.map((choice, index) => {
      const owner = byId.get(choice.itemId);
      const checked = drill.selected.includes(choice.key) ? 'checked' : '';
      return `
        <label class="shot-choice">
          <input type="checkbox" value="${escapeHtml(choice.key)}" ${checked} ${drill.checked ? 'disabled' : ''}>
          <img decoding="async" src="${escapeHtml(owner.xrays[choice.xrayIndex])}" alt="候选 X 光 ${index + 1}">
        </label>`;
    }).join('');
    const reveal = drill.checked ? '' : 'is-hidden';
    $('image-drill-card').innerHTML = `
      <div class="question-meta"><span class="type-badge">列位练习</span><span class="question-number">${escapeHtml(item.category)} · ${escapeHtml(item.machine)}</span></div>
      <h3 class="item-name">${escapeHtml(item.name)}</h3>
      <figure class="shot photo-shot compact">
        <img decoding="async" class="zoomable" src="${escapeHtml(item.photo)}" alt="${escapeHtml(item.name)} 实物原图">
        <figcaption>实物原图</figcaption>
      </figure>
      <p class="drill-prompt">选出属于这一件的全部 X 光。多选、少选都算错。</p>
      <div class="choice-grid">${choices}</div>
      <div id="image-drill-reveal" class="${reveal}">
        <p>原卷上的列，从左到右：</p>
        <div class="xray-row">${xrayFigures(item, { zoomable: true, lazy: true })}</div>
      </div>`;
    if (!drill.checked) {
      for (const input of $('image-drill-card').querySelectorAll('input')) {
        input.addEventListener('change', () => {
          drill.selected = [...$('image-drill-card').querySelectorAll('input:checked')].map((node) => node.value);
        });
      }
    } else {
      const result = gradeColumnSelection(drill.answerKeys, drill.selected);
      for (const label of $('image-drill-card').querySelectorAll('.shot-choice')) {
        const key = label.querySelector('input').value;
        label.classList.toggle('correct-option', drill.answerKeys.includes(key));
        label.classList.toggle('wrong-option', drill.selected.includes(key) && !drill.answerKeys.includes(key));
      }
      $('image-drill-feedback').hidden = false;
      $('image-drill-feedback').className = `feedback ${result.correct ? '' : 'incorrect'}`;
      $('image-drill-feedback').innerHTML = result.correct
        ? '<strong>列选对了</strong><span>下面按原卷顺序重排这一件的 X 光。</span>'
        : `<strong>列没有选全</strong><span>漏选 ${result.missed.length} 张，多选 ${result.extra.length} 张。正确的列已经标出。</span>`;
    }
    $('image-drill-check').hidden = drill.checked;
    $('image-drill-next').hidden = !drill.checked;
  }

  function checkDrill() {
    if (!drill.selected.length) {
      showToast('请先选出属于这一件的 X 光。');
      return;
    }
    const result = gradeColumnSelection(drill.answerKeys, drill.selected);
    const wrong = new Set(state.drillWrongIds);
    if (result.correct) wrong.delete(drill.itemId);
    else wrong.add(drill.itemId);
    state.drillWrongIds = [...wrong];
    drill.checked = true;
    drillCache.set(drill.itemId, { ...drill, selected: [...drill.selected] });
    persist();
    renderDrill();
  }

  function jumpDrill(index) {
    if (!drillQueue.length) return;
    state.drill.index = clampDrillIndex(index, drillQueue.length);
    persist();
    showCurrentDrill();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function moveDrill(delta) {
    const next = state.drill.index + delta;
    if (next >= drillQueue.length) {
      if (state.drill.order === 'shuffle') rebuildDrillQueue({ reshuffle: true });
      state.drill.index = 0;
      persist();
      showToast(state.drill.order === 'shuffle' ? '这一轮已经练完，重新洗牌后再练一遍。' : '这一轮已经练完，从头再练一遍。');
      showCurrentDrill();
      return;
    }
    jumpDrill(Math.max(0, next));
  }

  function readExamCount() {
    const available = filterItems(bank, examScope()).length;
    const input = $('image-exam-count');
    const raw = Number(input.value);
    if (!Number.isInteger(raw) || raw < 1) throw new RangeError('题数要是正整数');
    if (raw > available) throw new RangeError(`这个范围最多 ${available} 道`);
    return raw;
  }

  function startExam() {
    try {
      const questions = buildImageExam(filterItems(bank, examScope()), readExamCount(), Math.random, bank);
      state.exam = {
        questions,
        index: 0,
        answers: {},
        machine: examScope().machine,
        categories: examCategories(),
      };
      persist();
      renderExam();
      showView('image-exam-view');
    } catch (error) {
      showToast(error.message);
    }
  }

  function renderExam() {
    const exam = state.exam;
    const question = exam.questions[exam.index];
    const item = byId.get(question.itemId);
    const selected = exam.answers[String(exam.index)] ?? '';
    const categories = exam.categories?.length ? exam.categories : examCategories();
    const options = categories.map((category) => `
      <label class="category-choice">
        <input type="radio" name="image-exam-option" value="${escapeHtml(category)}" ${selected === category ? 'checked' : ''}>
        <span>${escapeHtml(category)}</span>
      </label>`).join('');
    $('image-exam-progress-text').textContent = `第 ${exam.index + 1} 题 / 共 ${exam.questions.length} 题`;
    $('image-exam-progress-bar').style.width = `${((exam.index + 1) / exam.questions.length) * 100}%`;
    const answered = Object.keys(exam.answers).length;
    $('image-exam-answered').textContent = `已答 ${answered}/${exam.questions.length}`;
    $('image-exam-card').innerHTML = `
      <div class="question-meta"><span class="type-badge">图像考试</span><span class="question-number">${item.xrays.length} 个角度</span></div>
      <h3 class="item-name">这些 X 光属于哪一类违禁品？</h3>
      <p class="drill-prompt">对照正放、直放、斜放等角度，选出种类。点图可以看大图。</p>
      <div class="exam-xray-row" data-count="${item.xrays.length}">${xrayFigures(item, { zoomable: true })}</div>
      <div class="category-grid">${options}</div>`;
    const ahead = exam.questions[exam.index + 1];
    afterImages($('image-exam-card'), () => {
      if (!ahead) return;
      warmItem(byId.get(ahead.itemId));
    });
    $('image-exam-prev').disabled = exam.index === 0;
    const atEnd = exam.index === exam.questions.length - 1;
    $('image-exam-next').hidden = atEnd;
    $('image-exam-submit').hidden = !atEnd;
    for (const input of $('image-exam-card').querySelectorAll('input')) {
      input.addEventListener('change', () => {
        state.exam.answers[String(state.exam.index)] = input.value;
        persist();
        $('image-exam-answered').textContent = `已答 ${Object.keys(state.exam.answers).length}/${state.exam.questions.length}`;
      });
    }
  }

  function moveExam(delta) {
    state.exam.index = Math.min(Math.max(state.exam.index + delta, 0), state.exam.questions.length - 1);
    persist();
    renderExam();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function submitExam() {
    const unanswered = state.exam.questions.filter((_, index) => !state.exam.answers[String(index)]).length;
    if (unanswered && !window.confirm(`还有 ${unanswered} 道题未作答，确定交卷吗？`)) return;
    lastReport = gradeImageExam(state.exam.questions, state.exam.answers);
    state.lastExam = {
      correctCount: lastReport.correctCount,
      totalCount: lastReport.totalCount,
      accuracy: lastReport.accuracy,
    };
    state.exam = null;
    persist();
    renderResults(lastReport);
    showView('image-results-view');
  }

  function renderResults(report) {
    $('image-result-accuracy').textContent = `${report.accuracy}%`;
    $('image-result-summary').textContent = `答对 ${report.correctCount}/${report.totalCount} 题。`;
    $('image-result-count').textContent = `${report.mistakes.length} 道错题`;
    $('image-results-container').innerHTML = report.mistakes.length
      ? report.mistakes.map((mistake) => mistakeMarkup(mistake)).join('')
      : '<div class="empty-state"><strong>全部答对</strong><p>这次没有认错种类的 X 光。</p></div>';
  }

  function mistakeMarkup(mistake) {
    const item = byId.get(mistake.question.itemId);
    const selected = mistake.selected || '未作答';
    return `<article class="mistake-card">
      <span class="type-badge">${escapeHtml(item.category)} · ${mistake.selected ? '选错种类' : '未作答'}</span>
      <h4>${mistake.index + 1}. ${escapeHtml(item.name)}</h4>
      <div class="shot-layout">
        <figure class="shot photo-shot">
          <img decoding="async" loading="lazy" class="zoomable" src="${escapeHtml(item.photo)}" alt="${escapeHtml(item.name)} 实物原图">
          <figcaption>实物原图</figcaption>
        </figure>
        <div class="exam-xray-row" data-count="${item.xrays.length}">${xrayFigures(item, { zoomable: true, lazy: true })}</div>
      </div>
      <div class="answer-compare">
        <div class="answer-box wrong"><strong>你的选择</strong><br>${escapeHtml(selected)}</div>
        <div class="answer-box correct"><strong>正确种类</strong><br>${escapeHtml(item.category)}</div>
      </div>
    </article>`;
  }

  function openLightbox(src, alt) {
    const box = $('image-lightbox');
    const image = $('image-lightbox-img');
    image.src = src;
    image.alt = alt || '放大查看';
    box.hidden = false;
  }

  function closeLightbox() {
    $('image-lightbox').hidden = true;
    $('image-lightbox-img').removeAttribute('src');
  }

  function clearRecords() {
    state = createDefaultState();
    drillCache.clear();
    try { storage.removeItem(STORAGE_KEY); } catch { /* in-memory reset still applies */ }
    refreshHome();
  }

  $('image-study-start').addEventListener('click', whenBankReady(() => startStudy(false)));
  $('image-study-continue').addEventListener('click', whenBankReady(() => startStudy(true)));
  $('image-drill-start').addEventListener('click', whenBankReady(startDrill));
  $('image-study-prev').addEventListener('click', () => moveStudy(-1));
  $('image-study-next').addEventListener('click', () => moveStudy(1));
  $('image-hide-name').addEventListener('click', () => {
    state.study.hideName = !state.study.hideName;
    persist();
    renderStudy();
  });
  $('image-drill-check').addEventListener('click', checkDrill);
  $('image-drill-prev').addEventListener('click', () => moveDrill(-1));
  $('image-drill-next').addEventListener('click', () => {
    $('image-drill-feedback').hidden = true;
    moveDrill(1);
  });
  $('image-drill-slider').addEventListener('input', () => {
    const total = drillQueue.length || 1;
    $('image-drill-progress-text').textContent = `第 ${$('image-drill-slider').value} / 共 ${total} 件`;
  });
  $('image-drill-slider').addEventListener('change', () => {
    jumpDrill(jumpDrillIndex($('image-drill-slider').value, drillQueue.length));
  });
  $('image-drill-order').addEventListener('change', () => {
    const currentId = drillQueue[state.drill.index];
    state.drill.order = $('image-drill-order').value === 'shuffle' ? 'shuffle' : 'sequential';
    rebuildDrillQueue({ reshuffle: state.drill.order === 'shuffle' });
    const nextIndex = drillQueue.indexOf(currentId);
    state.drill.index = nextIndex >= 0 ? nextIndex : 0;
    persist();
    showCurrentDrill();
  });
  $('image-exam-start').addEventListener('click', whenBankReady(startExam));
  $('image-resume-exam-button').addEventListener('click', whenBankReady(() => {
    if (!isCategoryExam(state.exam)) {
      state.exam = null;
      persist();
      refreshHome();
      showToast('未完成的图像考试无法恢复。');
      return;
    }
    state.exam.questions = state.exam.questions.filter((question) => byId.has(question.itemId));
    if (!state.exam.questions.length) {
      state.exam = null;
      persist();
      refreshHome();
      showToast('未完成的图像考试无法恢复。');
      return;
    }
    state.exam.categories = examCategories();
    state.exam.index = clampDrillIndex(state.exam.index, state.exam.questions.length);
    renderExam();
    showView('image-exam-view');
  }));
  $('image-exam-prev').addEventListener('click', () => moveExam(-1));
  $('image-exam-next').addEventListener('click', () => moveExam(1));
  $('image-exam-submit').addEventListener('click', submitExam);
  $('image-exam-machine').addEventListener('change', refreshHome);
  $('image-lightbox').addEventListener('click', closeLightbox);
  document.addEventListener('click', (event) => {
    const image = event.target.closest('img.zoomable');
    if (!image) return;
    event.preventDefault();
    openLightbox(image.src, image.alt);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('image-lightbox').hidden) closeLightbox();
  });
  for (const button of document.querySelectorAll('[data-action="exit-home"]')) {
    button.addEventListener('click', refreshHome);
  }

  bankPromise.then((items) => {
    bank = items;
    byId = new Map(items.map((item) => [item.id, item]));
    refreshHome();
    const ahead = filterItems(bank, { category: state.study.category, machine: state.study.machine }).slice(0, 2);
    for (const item of ahead) warmItem(item);
  }).catch(() => {
    $('image-stat-line').textContent = '图像库读取失败';
    $('image-study-summary').textContent = '图像库读取失败，请刷新页面再试。';
  });

  return { clearRecords, refreshHome };
}
