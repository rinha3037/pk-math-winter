/**
 * PK수학 신규 입반 대기 신청 — 서버 (Google Apps Script)
 * 새 스프레드시트의 확장 프로그램 → Apps Script 에 전체를 붙여넣으세요. 설치 방법: SETUP.md
 */
// db = { settings(), saveSettings(s), rows(), append(row), update(no, patch), remove(nos) }
var WAIT = '대기', OFFER = 'TO안내', VISIT = '상담예정', IN = '입반', END = '종료';
var STATUSES = [WAIT, OFFER, VISIT, IN, END];
var GRADES = ['중1', '중2', '중3', '고1', '고2', '고3'];

var DEFAULT_SETTINGS = {
  gradeNote: '2027년 새 학년 기준', // 신청서 학년 칸 옆 설명
  offerHours: 48,                   // TO 안내 후 답변 기한(시간)
  checkDays: 30,                    // 마지막 연락 후 이 기간이 지나면 관리자 화면에 표시(일)
  open: true,                       // 신청 받기
  slots: [                          // 정규반 4개 반 (무학년제). 이후에는 관리자 페이지에서 바꿉니다.
    { code: 'S1', name: '월·수·금 1타임', days: '', time: '월·수 5:30–7:30 / 금 5:30–8:30', group: '전체', capacity: 9, enrolled: 9 },
    { code: 'S2', name: '화·목·토 1타임', days: '', time: '화·목 5:00–7:30 / 토 10:00–12:30', group: '전체', capacity: 9, enrolled: 9 },
    { code: 'S3', name: '월·수·토 2타임', days: '', time: '월·수 7:30–10:00 / 토 3:30–6:30', group: '전체', capacity: 9, enrolled: 9 },
    { code: 'S4', name: '화·목·토 2타임', days: '', time: '화·목 7:30–10:00 / 토 12:30–3:30', group: '전체', capacity: 9, enrolled: 9 }
  ]
};

// ───────── 도우미 ─────────
function bad_(m) { return { ok: false, error: 'invalid', message: m }; }
function clean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max).replace(/^[=+\-@]+/, ''); // 시트 수식 주입 방지
}
function stamp_(ms) { return new Date(ms + 9 * 3600000).toISOString().slice(0, 16).replace('T', ' '); } // 한국시간 'YYYY-MM-DD HH:mm'
function ms_(s) { return s ? new Date(String(s).replace(' ', 'T') + ':00+09:00').getTime() : 0; }
function phone_(v) {
  var d = String(v || '').replace(/\D/g, '');
  return /^01\d{8,9}$/.test(d) ? d.replace(/^(\d{3})(\d{3,4})(\d{4})$/, '$1-$2-$3') : '';
}
function fits_(slot, grade) { return slot.group === '전체' || (slot.group === '중등') === (grade.charAt(0) === '중'); }
function wants_(r, code) { return r.slots.split(',').indexOf(code) >= 0; }
function find_(list, key, v) { return list.filter(function (x) { return x[key] === v; })[0]; }

// 시간대별 TO 계산
function seats_(s, rows) {
  var out = {};
  s.slots.forEach(function (k) {
    var hold = rows.filter(function (r) { return (r.status === OFFER || r.status === VISIT) && r.assigned === k.code; }).length;
    var queue = rows.filter(function (r) { return r.status === WAIT && wants_(r, k.code); });
    out[k.code] = { hold: hold, queue: queue.length, free: k.capacity - k.enrolled - hold };
  });
  return out;
}

// ───────── 학부모 ─────────
function publicInfo_(db) {
  var s = db.settings();
  return { // 학부모에게는 재원 인원이나 대기 인원을 보내지 않습니다.
    ok: true, open: s.open && s.slots.length > 0, ready: s.slots.length > 0,
    gradeNote: s.gradeNote, offerHours: s.offerHours,
    slots: s.slots.map(function (k) { return { code: k.code, name: k.name, days: k.days, time: k.time, group: k.group }; })
  };
}

function apply_(db, b, now) {
  if (b.website) return bad_('잘못된 요청입니다.'); // 봇 차단용 숨김 칸
  var s = db.settings();
  if (!s.open || !s.slots.length) return bad_('지금은 신청을 받고 있지 않습니다. 학원으로 연락 주세요.');
  var name = clean_(b.name, 20), phone = phone_(b.phone), grade = GRADES.indexOf(b.grade) >= 0 ? b.grade : '';
  if (!grade) return bad_('학년을 선택해 주세요.');
  var picked = s.slots.filter(function (k) { return (b.slots || []).indexOf(k.code) >= 0 && fits_(k, grade); });
  if (!picked.length) return bad_('희망 시간대를 하나 이상 선택해 주세요.');
  if (!name) return bad_('학생 이름을 입력해 주세요.');
  if (!phone) return bad_('학부모 휴대폰 번호를 확인해 주세요.');
  if (b.agree !== true) return bad_('개인정보 수집·이용에 동의해 주세요.');
  if (b.checkin !== true) return bad_('대기 여부 확인 연락에 동의해 주세요.');
  var rows = db.rows();
  var dup = rows.filter(function (r) { return r.name === name && r.phone === phone && r.status !== END && r.status !== IN; })[0];
  if (dup) return { ok: false, error: 'duplicate', message: name + ' 학생은 이미 신청되어 있습니다.\n희망 시간대 변경은 학원으로 연락 주세요.' };
  var max = rows.reduce(function (m, r) { return Math.max(m, Number(r.no) || 0); }, 0);
  var row = {
    no: ('00' + (max + 1)).slice(-Math.max(3, String(max + 1).length)), at: stamp_(now), status: WAIT,
    name: name, grade: grade, school: clean_(b.school, 20), phone: phone,
    slots: picked.map(function (k) { return k.code; }).join(','), note: clean_(b.note, 300),
    checkin: 'O', marketing: b.marketing === true ? 'O' : '', assigned: '', offeredAt: '', visitAt: '', contactedAt: '', passed: '', memo: ''
  };
  db.append(row);
  return { ok: true, no: row.no, status: row.status, name: name, slots: picked.map(function (k) { return k.name; }) };
}

function lookup_(db, name, last4) {
  name = clean_(name, 20); last4 = String(last4 || '').replace(/\D/g, '');
  if (!name || last4.length !== 4) return bad_('학생 이름과 휴대폰 번호 뒤 4자리를 입력해 주세요.');
  var s = db.settings();
  return { ok: true, results: db.rows().filter(function (r) { return r.name === name && r.phone.slice(-4) === last4; }).map(function (r) {
    return { no: r.no, at: r.at, status: r.status, visitAt: r.visitAt,
      slots: r.slots.split(',').map(function (c) { return (find_(s.slots, 'code', c) || {}).name; }).filter(Boolean) };
  }) };
}

// ───────── 관리자 ─────────
function dashboard_(db, now) {
  var s = db.settings(), rows = db.rows();
  return { ok: true, settings: s, rows: rows, seats: seats_(s, rows), now: stamp_(now) };
}

// 신규 입반이 가능할 때 연락 순서: 이 TO를 이미 한 번 넘긴 분은 뒤로 → 신청 순서
function rank_(s, rows, code) {
  var slot = find_(s.slots, 'code', code);
  if (!slot) return [];
  var passed = function (r) { return String(r.passed).split(',').indexOf(code) >= 0 ? 1 : 0; };
  return rows.filter(function (r) { return r.status === WAIT && wants_(r, code) && fits_(slot, r.grade); })
    .sort(function (a, b) { return passed(a) - passed(b) || (a.at < b.at ? -1 : a.at > b.at ? 1 : Number(a.no) - Number(b.no)); });
}

function setEnrolled_(db, code, diff) {
  var s = db.settings(), k = find_(s.slots, 'code', code);
  if (!k) return;
  k.enrolled = Math.max(0, k.enrolled + diff);
  db.saveSettings(s);
}

function update_(db, b, now) {
  var s = db.settings(), r = find_(db.rows(), 'no', String(b.no)), p = {};
  if (!r) return bad_('해당 신청을 찾을 수 없습니다.');
  if (b.memo != null) p.memo = clean_(b.memo, 300);
  if (b.contacted) p.contactedAt = stamp_(now);
  if (b.status) {
    if (STATUSES.indexOf(b.status) < 0) return bad_('상태 값이 올바르지 않습니다.');
    var to = b.status, code = b.assigned || r.assigned;
    if (to === OFFER || to === VISIT || to === IN) {
      if (!find_(s.slots, 'code', code)) return bad_('어느 시간대 TO인지 먼저 골라 주세요.');
      p.assigned = code;
    }
    if (to === OFFER) { p.offeredAt = stamp_(now); p.contactedAt = stamp_(now); p.visitAt = ''; }
    if (to === VISIT) {
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(b.visitAt || '')) return bad_('방문 상담 날짜와 시간을 넣어 주세요.');
      p.visitAt = b.visitAt; p.contactedAt = stamp_(now);
    }
    if (to === WAIT || to === END) {
      if (b.pass && r.assigned && String(r.passed).split(',').indexOf(r.assigned) < 0) p.passed = r.passed ? r.passed + ',' + r.assigned : r.assigned;
      p.assigned = ''; p.offeredAt = ''; p.visitAt = '';
    }
    // 입반 확정·취소에 따라 그 시간대의 재원 인원을 맞춥니다.
    if (r.status === IN && (to !== IN || r.assigned !== code)) setEnrolled_(db, r.assigned, -1);
    if (to === IN && (r.status !== IN || r.assigned !== code)) setEnrolled_(db, code, 1);
    p.status = to;
  }
  db.update(r.no, p);
  return dashboard_(db, now);
}

function enrolled_(db, b, now) { setEnrolled_(db, b.code, b.diff > 0 ? 1 : -1); return dashboard_(db, now); }

function purge_(db, now) {
  db.remove(db.rows().filter(function (r) { return r.status === END; }).map(function (r) { return r.no; }));
  return dashboard_(db, now);
}

function saveSettings_(db, x, now) {
  var codes = {}, err = '', rows = db.rows();
  var num = function (v, min, d) { v = Math.round(Number(v)); return isNaN(v) ? d : Math.max(min, v); };
  var slots = ((x && x.slots) || []).map(function (k, i) {
    var o = { code: clean_(k.code, 10), name: clean_(k.name, 30), days: clean_(k.days, 30), time: clean_(k.time, 60),
      group: ['중등', '고등', '전체'].indexOf(k.group) >= 0 ? k.group : '전체', capacity: num(k.capacity, 1, 9), enrolled: num(k.enrolled, 0, 0) };
    if (!o.name) err = err || (i + 1) + '번째 시간대 이름을 입력해 주세요.';
    if (!o.code || codes[o.code]) err = err || '시간대 코드가 겹칩니다. 다시 추가해 주세요.';
    codes[o.code] = 1;
    return o;
  });
  if (err) return bad_(err);
  var used = rows.filter(function (r) { return r.assigned && r.status !== IN && !codes[r.assigned]; })[0];
  if (used) return bad_(used.name + ' 학생이 배정된 시간대는 지울 수 없습니다. 먼저 상태를 바꿔 주세요.');
  db.saveSettings({ gradeNote: clean_(x.gradeNote, 40), offerHours: num(x.offerHours, 1, 48), checkDays: num(x.checkDays, 1, 30), open: x.open !== false, slots: slots });
  return dashboard_(db, now);
}

// ═════════ 구글 시트 연결 (Google Apps Script) ═════════
var TZ = 'Asia/Seoul';
var SHEET = '입반대기';
var NOTIFY_EMAIL = true; // 새 신청이 오면 원장님 Gmail로 알림. 끄려면 false
var COLS = [['no', '접수번호'], ['at', '신청일시'], ['status', '상태'], ['name', '학생 이름'], ['grade', '학년'], ['school', '학교'], ['phone', '학부모 연락처'],
  ['slots', '희망 시간대 코드'], ['note', '학습 고민'], ['checkin', '대기 확인 연락 동의'], ['marketing', '교육 인사이트 수신 동의'], ['assigned', '배정 시간대 코드'],
  ['offeredAt', 'TO 안내'], ['visitAt', '방문 상담'], ['contactedAt', '마지막 연락'], ['passed', '넘긴 TO'], ['memo', '메모']];

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet(), sh = ss.getSheetByName(SHEET);
  if (sh) return sh;
  sh = ss.insertSheet(SHEET, 0);
  sh.getRange(1, 1, sh.getMaxRows(), COLS.length).setNumberFormat('@');
  sh.getRange(1, 1, 1, COLS.length).setValues([COLS.map(function (c) { return c[1]; })]).setFontWeight('bold').setBackground('#1a7cf5').setFontColor('#ffffff');
  sh.setFrozenRows(1);
  return sh;
}
function values_(row) { return COLS.map(function (c) { return row[c[0]] == null ? '' : String(row[c[0]]); }); }

var sheetDb = {
  settings: function () {
    var raw = PropertiesService.getScriptProperties().getProperty('SETTINGS');
    return JSON.parse(raw || JSON.stringify(DEFAULT_SETTINGS));
  },
  saveSettings: function (s) { PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify(s)); },
  rows: function () {
    var sh = sheet_(), last = sh.getLastRow();
    if (last < 2) return [];
    return sh.getRange(2, 1, last - 1, COLS.length).getDisplayValues().map(function (v, i) {
      var r = { rowIndex: i + 2 };
      COLS.forEach(function (c, j) { r[c[0]] = String(v[j]).trim(); });
      return r;
    }).filter(function (r) { return r.no; });
  },
  append: function (row) {
    var sh = sheet_(), n = sh.getLastRow() + 1;
    if (n > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 100);
    sh.getRange(n, 1, 1, COLS.length).setNumberFormat('@').setValues([values_(row)]);
    SpreadsheetApp.flush();
  },
  update: function (no, patch) {
    var r = this.rows().filter(function (x) { return x.no === no; })[0];
    if (!r) return;
    Object.keys(patch).forEach(function (k) { r[k] = patch[k]; });
    sheet_().getRange(r.rowIndex, 1, 1, COLS.length).setValues([values_(r)]);
    SpreadsheetApp.flush();
  },
  remove: function (nos) {
    var sh = sheet_();
    this.rows().filter(function (r) { return nos.indexOf(r.no) >= 0; }).reverse().forEach(function (r) {
      if (sh.getMaxRows() === 2) sh.insertRowAfter(2);
      sh.deleteRow(r.rowIndex);
    });
    SpreadsheetApp.flush();
  }
};

function doGet() { return guard_(function () { return publicInfo_(sheetDb); }); }

function doPost(e) {
  var b = {};
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return json_(bad_('잘못된 요청입니다.')); }
  return guard_(function () {
    if (b.action === 'apply') {
      var r = locked_(function () { return apply_(sheetDb, b, Date.now()); });
      if (r.ok) notify_(b, r);
      return r;
    }
    if (b.action === 'lookup') return lookup_(sheetDb, b.name, b.last4);
    if (b.action === 'admin') return admin_(b);
    return bad_('잘못된 요청입니다.');
  });
}

function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'busy', message: '처리가 늦어지고 있습니다. 잠시 후 다시 시도해 주세요.' };
  try { return fn(); } finally { lock.releaseLock(); }
}
function guard_(fn) {
  try { return json_(fn()); }
  catch (err) { console.error(err); return json_({ ok: false, error: 'server', message: '일시적인 오류입니다. 잠시 후 다시 시도해 주세요.' }); }
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function admin_(b) {
  var props = PropertiesService.getScriptProperties(), hasPw = !!props.getProperty('ADMIN_HASH'), now = Date.now();
  if (b.op === 'hasPassword') return { ok: true, hasPassword: hasPw };
  if (b.op === 'setPassword') {
    if (hasPw) return bad_('이미 비밀번호가 설정되어 있습니다.');
    return setPw_(props, b.key);
  }
  var auth = auth_(props, b.key);
  if (auth) return auth;
  if (b.op === 'dashboard') return dashboard_(sheetDb, now);
  if (b.op === 'changePassword') return setPw_(props, b.newKey);
  return locked_(function () {
    if (b.op === 'update') return update_(sheetDb, b, now);
    if (b.op === 'enrolled') return enrolled_(sheetDb, b, now);
    if (b.op === 'saveSettings') return saveSettings_(sheetDb, b.settings, now);
    if (b.op === 'purge') return purge_(sheetDb, now);
    return bad_('알 수 없는 요청입니다.');
  });
}
function setPw_(props, key) {
  if (!key || String(key).length < 6) return bad_('비밀번호는 6자 이상으로 정해 주세요.');
  var salt = Utilities.getUuid();
  props.setProperties({ ADMIN_SALT: salt, ADMIN_HASH: hash_(salt, key) });
  return { ok: true };
}
function auth_(props, key) {
  var cache = CacheService.getScriptCache(), fails = Number(cache.get('ADMIN_FAILS') || 0), h = props.getProperty('ADMIN_HASH');
  if (fails >= 10) return { ok: false, error: 'locked', message: '비밀번호를 여러 번 틀려 10분간 잠겼습니다.' };
  if (!h) return { ok: false, error: 'nopassword', message: '관리자 비밀번호를 먼저 만들어 주세요.' };
  if (!key || hash_(props.getProperty('ADMIN_SALT'), key) !== h) {
    cache.put('ADMIN_FAILS', String(fails + 1), 600);
    return { ok: false, error: 'auth', message: '비밀번호가 맞지 않습니다.' };
  }
  return null;
}
function hash_(salt, key) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + ':' + key, Utilities.Charset.UTF_8));
}

/** 비밀번호를 잊었을 때 Apps Script 편집기에서 실행하세요. */
function resetAdminPassword() {
  var p = PropertiesService.getScriptProperties();
  p.deleteProperty('ADMIN_HASH'); p.deleteProperty('ADMIN_SALT');
  CacheService.getScriptCache().remove('ADMIN_FAILS');
}

function notify_(b, r) {
  if (!NOTIFY_EMAIL) return;
  try {
    var to = Session.getEffectiveUser().getEmail();
    if (to) MailApp.sendEmail({ to: to, name: 'PK수학 입반 대기',
      subject: '[PK수학] 입반 대기 신청: ' + r.name + ' · ' + b.grade,
      body: ['새 입반 대기 신청이 들어왔습니다.', '', '학생: ' + r.name + ' (' + b.grade + ')', '희망 시간대: ' + r.slots.join(', '),
        '', '연락처와 자세한 내용은 관리자 페이지에서 확인하세요.'].join('\n') });
  } catch (err) { console.error(err); return String(err); } // 알림이 실패해도 접수에는 영향이 없습니다.
}

/** 설치 후 한 번 실행하세요: 시트를 만들고 이메일 권한을 승인하고 테스트 메일을 보냅니다. */
function setup() {
  sheet_();
  var err = notify_({ grade: '중2' }, { status: WAIT, name: '테스트', slots: ['테스트 시간대'] });
  if (err) throw new Error('알림 메일을 보내지 못했습니다: ' + err);
}
