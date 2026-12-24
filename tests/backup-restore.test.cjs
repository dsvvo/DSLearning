// Backup export -> restore round trip and restore guards (DSAdmin#10).
// Runs the app's main inline script in a Node vm with stub DOM, memory localStorage and a
// counting cloud-sync hook. Made-up data only; never touches Firebase or a real browser profile.
// Usage: node tests/backup-restore.test.cjs
'use strict';
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
const main = scripts.find(s => s.includes("const STORAGE_KEY = 'uscpa_command_center_v2'"));
if (!main) throw new Error('Main app script not found in index.html');

// A stand-in for any DOM node or library object: every property is another stub, calls return a stub.
function makeStub() {
  const fn = function () { return stub; };
  const stub = new Proxy(fn, {
    get(_t, key) {
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return function* () {};
      if (key === 'then') return undefined;
      if (key === 'length') return 0;
      if (key === 'value' || key === 'textContent' || key === 'innerHTML') return '';
      return stub;
    },
    set() { return true; },
    apply() { return stub; },
    construct() { return stub; }
  });
  return stub;
}

function boot(savedState) {
  const store = new Map();
  const counters = { writes: 0, syncs: 0, toasts: [], confirms: [] };
  const localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { counters.writes += 1; store.set(k, String(v)); },
    removeItem: k => { store.delete(k); }
  };
  const ctx = {
    console, JSON, Math, Date, Object, Array, Number, String, Boolean, Set, Map, Symbol, Error, TypeError,
    Promise, RegExp, isFinite, parseInt, parseFloat,
    localStorage,
    document: makeStub(),
    lucide: makeStub(),
    Chart: makeStub(),
    navigator: makeStub(),
    setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0,
    addEventListener: () => {},
    Blob: function (parts) { ctx.__lastBlob = parts.join(''); }, URL: { createObjectURL: () => '', revokeObjectURL: () => {} },
    FileReader: class {
      readAsText(file) { this.onload({ target: { result: file.text } }); }
    },
    confirmAnswer: true
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.confirm = (msg) => { counters.confirms.push(String(msg)); return ctx.confirmAnswer; };
  if (savedState) store.set('uscpa_command_center_v2', JSON.stringify(savedState));
  vm.createContext(ctx);
  vm.runInContext(main, ctx, { filename: 'index.html#main' });
  // Count toasts and cloud syncs after boot (boot itself must not write).
  vm.runInContext('showToast = (m, t) => window.__toast(m, t || "success");', ctx);
  ctx.__toast = (m, t) => counters.toasts.push({ m: String(m), t });
  ctx.syncStateToCloud = () => { counters.syncs += 1; };
  counters.writes = 0;
  const get = expr => vm.runInContext(expr, ctx);
  return {
    ctx, counters, get,
    state: () => JSON.parse(JSON.stringify(get('appState'))),
    exportText: () => { get('exportDataJSON()'); return ctx.__lastBlob; },  // the app's own export
    restore(text, { confirm = true } = {}) {
      ctx.confirmAnswer = confirm;
      ctx.__evt = { target: { files: [{ name: 'backup.json', text }], value: 'backup.json' } };
      get('importDataJSON(window.__evt)');
    }
  };
}

// ---- made-up study data ----
function seededState(app) {
  const s = app.state();
  const far = s.modules.FAR;
  far[0].completed = true; far[0].completedDate = '2026-01-05'; far[0].confidence = 'High';
  far[0].reviews = { r1: '2026-01-06' };
  far[0].sessions = [
    { id: 'sess-test-1', correct: 7, total: 10, pct: 70, dateLabel: 'Test A', duration: '10m' },
    { id: 'sess-test-2', correct: 9, total: 12, pct: 75, dateLabel: 'Test B', duration: '12m' }
  ];
  far[0].mcqCorrect = 16; far[0].mcqTotal = 22;
  far[1].sessions = [{ id: 'sess-test-3', correct: 3, total: 5, pct: 60, dateLabel: 'Test C', duration: '5m' }];
  far[1].mcqCorrect = 3; far[1].mcqTotal = 5;
  s.modules.AUD = [{ id: 'aud-test-1', area: 'Test 1', title: 'Made-up AUD unit', studyDays: 1, completed: false,
    completedDate: '', reviews: {}, sessions: [], mcqCorrect: 0, mcqTotal: 0, confidence: 'Low' }];
  s.preferences.discipline = 'ISC';
  s.preferences.examOrder = ['AUD', 'FAR', 'REG', 'ISC'];
  s.preferences.studyStartDate = '2026-01-01';
  s.preferences.firstExamDate = '2026-04-01';
  s.errors = [
    { id: 'err-test-1', section: 'FAR', topic: 'Made-up topic', format: 'MCQ', cause: 'Concept', question: 'Q1', mastered: false },
    { id: 'err-test-2', section: 'AUD', topic: 'Made-up topic 2', format: 'MCQ', cause: 'Careless', question: 'Q2', mastered: true }
  ];
  return s;
}

function facts(s) {
  const mods = Object.values(s.modules).flat();
  const sessions = mods.flatMap(m => m.sessions || []);
  return {
    sessionIds: sessions.map(x => x.id).sort(),
    attempts: sessions.reduce((a, x) => a + x.total, 0),
    correct: sessions.reduce((a, x) => a + x.correct, 0),
    mcq: mods.reduce((a, m) => a + (m.mcqCorrect || 0) + '/' + (m.mcqTotal || 0) + ';', ''),
    errorIds: s.errors.map(e => e.id),
    progress: mods.map(m => [m.id, m.completed, m.completedDate, JSON.stringify(m.reviews), m.confidence]),
    preferences: s.preferences
  };
}

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('정상 왕복: 세션 ID·건수, 시도/정답 합계, 오답, 진도, 설정이 그대로', () => {
  const src = boot();
  const seed = seededState(src);
  const app = boot(seed);
  const exported = app.exportText();
  const before = facts(app.state());
  const target = boot();              // a fresh install restores the exported file
  target.restore(exported);
  const after = facts(target.state());
  assert.deepEqual(after, before);
  assert.equal(before.sessionIds.length, 3);
  assert.equal(before.attempts, 27);
  assert.equal(before.correct, 19);
  assert.equal(before.errorIds.length, 2);
  assert.deepEqual(target.state(), app.state(), 'restored state equals exported state');
  assert.equal(target.counters.confirms.length, 1, 'asked once before replacing');
  assert.equal(target.counters.syncs, 1, 'one cloud sync after confirmed restore');
  assert.ok(target.counters.writes >= 1);
  assert.equal(target.counters.toasts.at(-1).t, 'success');
});

test('Restore는 Merge가 아니라 전체 교체: 백업에 없는 현재 오답은 사라짐', () => {
  const src = boot();
  const backup = seededState(src);
  backup.errors = [backup.errors[0]];
  const current = seededState(src);
  current.errors = [{ id: 'err-current-only', section: 'REG', topic: 'Only here', format: 'MCQ', cause: 'Concept', question: 'Q', mastered: false }];
  const app = boot(current);
  app.restore(JSON.stringify(backup));
  assert.deepEqual(app.state().errors.map(e => e.id), ['err-test-1']);
});

test('확인 창에 현재 기록과 백업 기록 수가 나오고, 취소하면 아무것도 바뀌지 않음', () => {
  const src = boot();
  const app = boot(seededState(src));
  const before = app.state();
  const empty = boot().exportText();
  app.restore(empty, { confirm: false });
  assert.deepEqual(app.state(), before);
  assert.equal(app.counters.writes, 0);
  assert.equal(app.counters.syncs, 0);
  const msg = app.counters.confirms[0] || '';
  assert.match(msg, /Current data: .*3 practice sessions.*2 error log entries/s);
  assert.match(msg, /Backup file: .*0 practice sessions.*0 error log entries/s);
});

const badInputs = {
  'JSON이 아님': '{ not json',
  'null': 'null',
  '배열': '[]',
  '문자열': '"backup"',
  '필수 키 없음': JSON.stringify({ hello: 1 }),
  '빈 껍데기 (코덱스 재현: preferences·modules만 빈 객체)': JSON.stringify({ preferences: {}, modules: {} }),
  'examOrder 없음': JSON.stringify({ preferences: { discipline: 'BAR' }, modules: { FAR: [] } }),
  'examOrder에 모르는 과목': JSON.stringify({ preferences: { examOrder: ['FAR', 'XYZ'] }, modules: { FAR: [] } }),
  ...Object.fromEntries([
    ['null', null], ['배열', []], ['문자열', '2027-02-01'],
    ['날짜가 객체', { AUD: {} }], ['존재하지 않는 날짜', { AUD: '2027-02-29' }]
  ].map(([name, sectionDates]) => [
    'sectionDates ' + name,
    JSON.stringify({ preferences: { examOrder: ['FAR', 'AUD'], sectionDates }, modules: { FAR: [] } })
  ])),
  '알려진 과목 배열 없음': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { other: [] } }),
  '과목 값이 배열이 아님': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: {} } }),
  '모르는 과목 키': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [], XYZ: [] } }),
  '단원에 id 없음': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [{ title: 'x' }] } }),
  '단원 id 중복': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [{ id: 'a' }, { id: 'a' }] } }),
  'sessions가 배열이 아님': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [{ id: 'a', sessions: {} }] } }),
  '세션 숫자가 아님': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [{ id: 'a', sessions: [{ id: 's', correct: '7', total: 10 }] }] } }),
  '정답이 시도보다 많음': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [{ id: 'a', sessions: [{ id: 's', correct: 11, total: 10 }] }] } }),
  'mcq 합계 숫자 아님': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [{ id: 'a', mcqTotal: 'ten' }] } }),
  'errors가 배열이 아님': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [] }, errors: {} }),
  '오답 항목이 객체가 아님': JSON.stringify({ preferences: { examOrder: ['FAR'] }, modules: { FAR: [] }, errors: ['x'] })
};
for (const [label, text] of Object.entries(badInputs)) {
  test(`잘못된 형식 거부 (${label}): 상태 그대로, 저장·동기화 0회, 오류 표시, 확인 창 없음`, () => {
    const src = boot();
    const app = boot(seededState(src));
    const before = app.state();
    app.restore(text);
    assert.deepEqual(app.state(), before);
    assert.equal(app.counters.writes, 0, 'no localStorage write');
    assert.equal(app.counters.syncs, 0, 'no cloud sync');
    assert.equal(app.counters.confirms.length, 0, 'not offered for confirmation');
    assert.equal(app.counters.toasts.at(-1)?.t, 'error');
    assert.doesNotMatch(app.counters.toasts.at(-1).m, /<|XYZ|title/, 'toast does not echo file content');
  });
}

test('유효한 빈 백업(기록 0건인 새 설치본 내보내기)은 확인 뒤 받아들임', () => {
  const src = boot();
  const app = boot(seededState(src));
  app.restore(boot().exportText());
  const s = app.state();
  assert.equal(app.counters.confirms.length, 1);
  assert.equal(s.errors.length, 0);
  assert.equal(Object.values(s.modules).flat().flatMap(m => m.sessions).length, 0);
  assert.equal(app.counters.syncs, 1);
});

test('레거시 백업(errors·ISC/TCP·화면 키·단원 선택 필드 없음)은 기본값을 채워 받아들임', () => {
  const src = boot();
  const s = seededState(src);
  delete s.errors; delete s.activeProgressSection; delete s.progressFilter;
  delete s.modules.ISC; delete s.modules.TCP;
  delete s.modules.AUD[0].confidence; delete s.modules.AUD[0].sessions;
  delete s.preferences.sectionDates;
  const app = boot();
  app.restore(JSON.stringify(s));
  const r = app.state();
  assert.equal(app.counters.confirms.length, 1);
  assert.deepEqual(r.errors, []);
  for (const sec of ['FAR', 'AUD', 'REG', 'BAR', 'ISC', 'TCP']) assert.ok(Array.isArray(r.modules[sec]), sec);
  assert.ok(r.preferences.sectionDates && typeof r.preferences.sectionDates === 'object');
  assert.deepEqual(r.preferences.examOrder, ['AUD', 'FAR', 'REG', 'ISC']);
  assert.equal(r.modules.AUD[0].id, 'aud-test-1');
  assert.deepEqual(facts(r).sessionIds, ['sess-test-1', 'sess-test-2', 'sess-test-3']);
});

test('유효한 날짜와 비워 둔 날짜를 보존하고 과목 일부가 없어도 복원함', () => {
  const source = seededState(boot());
  source.preferences.sectionDates = { AUD: '', FAR: '2028-02-29' };
  const app = boot();
  app.restore(JSON.stringify(source));
  assert.deepEqual(app.state().preferences.sectionDates, source.preferences.sectionDates);
  assert.equal(app.counters.confirms.length, 1);
  assert.equal(app.counters.writes, 1);
  assert.equal(app.counters.syncs, 1);
});

let failed = 0;
for (const { name, fn } of tests) {
  try { fn(); console.log(`ok   ${name}`); }
  catch (e) { failed += 1; console.log(`FAIL ${name}\n     ${e.message.split('\n')[0]}`); }
}
console.log(`\n${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
