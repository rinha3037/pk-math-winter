// 입반 대기 신청 규칙. 모든 신청은 '대기'로 등록됩니다. 미리보기(api.js)와 구글 서버(apps-script/Code.gs)가 똑같이 이 규칙을 씁니다.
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
