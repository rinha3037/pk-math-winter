// 두 페이지가 함께 쓰는 서버 연결. SCRIPT_URL 이 비어 있으면 예시 데이터로 움직이는 미리보기가 됩니다.
window.PK = (function () {
  const URL_ = window.PK_CONFIG.SCRIPT_URL, DEMO = !URL_;
  if (!DEMO) {
    const read = async (r) => (await r).json();
    // text/plain 으로 보내야 CORS 사전요청 없이 Apps Script 로 전달됩니다.
    const post = (body) => read(fetch(URL_, { method: "POST", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) }));
    return { DEMO, publicInfo: () => read(fetch(URL_ + "?t=" + Date.now())), apply: (b) => post({ action: "apply", ...b }),
      lookup: (name, last4) => post({ action: "lookup", name, last4 }), admin: (b) => post({ action: "admin", ...b }) };
  }

  // ───── 미리보기 (이 브라우저에만 저장) ─────
  const KEY = "pk-waiting-demo-v4";
  let mem = null;
  const H = 3600000, ago = (h) => stamp_(Date.now() - h * H);
  function seed() {
    const row = (no, h, status, name, grade, slots, more) => ({ no, at: ago(h), status, name, grade, school: "", phone: "010-0000-0" + no, slots,
      note: "", checkin: "O", marketing: "", assigned: "", offeredAt: "", visitAt: "", contactedAt: "", passed: "", memo: "", ...more });
    return {
      settings: { ...DEFAULT_SETTINGS, slots: DEFAULT_SETTINGS.slots.map((k, i) => ({ ...k, enrolled: [8, 6, 9, 8][i] })) },
      rows: [
        row("001", 24 * 41, WAIT, "예시학생A", "중2", "S1", { contactedAt: ago(24 * 11), memo: "형제 상담 이력 있음" }),
        row("002", 24 * 33, WAIT, "예시학생B", "고1", "S3,S4", { contactedAt: ago(24 * 32), note: "내신은 괜찮은데 모의고사가 불안해요." }),
        row("003", 24 * 12, OFFER, "예시학생C", "고2", "S4", { assigned: "S4", offeredAt: ago(52), contactedAt: ago(52) }),
        row("004", 24 * 9, WAIT, "예시학생D", "중3", "S1", { contactedAt: ago(24 * 8), note: "도형 단원을 어려워합니다.", marketing: "O" }),
        row("005", 24 * 4, WAIT, "예시학생E", "고1", "S3", { contactedAt: ago(24 * 3) }),
        row("006", 24 * 2, VISIT, "예시학생F", "중1", "S2", { assigned: "S2", visitAt: stamp_(Date.now() + 26 * H).slice(0, 11) + "18:00", contactedAt: ago(20) }),
        row("007", 3, WAIT, "예시학생G", "중2", "S2", { note: "다른 학원에서 진도가 너무 빨랐어요." }),
      ] };
  }
  const load = () => { if (!mem) { try { mem = JSON.parse(localStorage.getItem(KEY)); } catch {} mem = mem || seed(); } return mem; };
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch {} };
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const db = {
    settings: () => copy(load().settings), saveSettings(s) { load().settings = copy(s); save(); },
    rows: () => copy(load().rows), append(r) { load().rows.push(r); save(); },
    update(no, p) { Object.assign(load().rows.find((r) => r.no === no), p); save(); },
    remove(nos) { mem.rows = load().rows.filter((r) => !nos.includes(r.no)); save(); },
  };
  const later = (fn) => new Promise((ok) => setTimeout(() => { mem = null; ok(copy(fn())); }, 150));
  return { DEMO,
    publicInfo: () => later(() => publicInfo_(db)), apply: (b) => later(() => apply_(db, b, Date.now())), lookup: (n, l) => later(() => lookup_(db, n, l)),
    reset() { mem = seed(); save(); },
    admin: (b) => later(() => ({ dashboard: () => dashboard_(db, Date.now()), update: () => update_(db, b, Date.now()), enrolled: () => enrolled_(db, b, Date.now()),
      saveSettings: () => saveSettings_(db, b.settings, Date.now()), purge: () => purge_(db, Date.now()) }[b.op] || (() => bad_("미리보기에서는 쓸 수 없는 기능입니다.")))()),
  };
})();
