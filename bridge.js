/* الجسر بين صفحة النظام وسكربت Google Apps Script.
   يوفّر نفس الدوال اللي كانت الصفحة تستخدمها (db / mcp / user / downloads / report). */
(() => {
  const API = window.APP_API || "", LS = "calls.auth", POLL = 25000;
  const clone = v => JSON.parse(JSON.stringify(v));
  let auth = null, info = null, rev = -1, pending = 0, bizP = null;
  const store = { schools: null, bizc: null, meta: {} };
  const subs = { schools: [], bizc: [] };
  try { auth = JSON.parse(localStorage.getItem(LS) || "null"); } catch (e) {}

  class ApiError extends Error { constructor(code, msg) { super(msg || code); this.code = code; } }

  async function raw(op, body, key) {
    const ac = new AbortController(), t = setTimeout(() => ac.abort(), 90000);
    try {
      // text/plain حتى المتصفح ما يرسل طلب تمهيدي (Apps Script ما يدعمه)
      const r = await fetch(API, { method: "POST", redirect: "follow", signal: ac.signal,
        headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify({ key, op, ...body }) });
      let j; try { j = await r.json(); } catch (e) { throw new ApiError("bad_response"); }
      if (!j.ok) throw new ApiError(j.code || "error", j.message);
      return j;
    } finally { clearTimeout(t); }
  }
  async function call(op, body) {
    for (let i = 0; ; i++) {
      try { return await raw(op, body, auth && auth.key); }
      catch (e) {
        if (e.code === "bad_key") { logout(); throw e; }
        const temporary = !(e instanceof ApiError) || e.code === "bad_response" || e.code === "busy";
        if (!temporary || i >= 1) throw e;
        await new Promise(r => setTimeout(r, 1500));
      }
    }
  }
  function logout() { try { localStorage.removeItem(LS); } catch (e) {} location.reload(); }

  /* ---------- شاشة الدخول ---------- */
  let loginP = null;
  function login() { return loginP || (loginP = doLogin()); }
  async function doLogin() {
    if (API && auth && auth.key) {
      try { info = await raw("auth", {}, auth.key); addLogout(); return; }
      catch (e) { if (e.code !== "bad_key") return form("ما كدرت أتصل بالشيت. تأكدي من الانترنت وحاولي مرة ثانية."); }
    }
    return form("");
  }
  function form(msg) {
    return new Promise(done => {
      const o = document.createElement("div");
      o.className = "modal"; o.style.zIndex = 99;
      o.innerHTML = `<form class="mbox" style="width:min(420px,100%)"><div class="mhead"><h2>🔒 الدخول للنظام</h2></div><div class="mbody">
        <label class="f">الرمز السري<input id="lgK" type="password" autocomplete="current-password" required></label>
        <label class="f" style="margin-top:10px">اسمج (حتى تنحسب الاتصالات باسمج)<input id="lgN" autocomplete="name" required></label>
        <p class="note" id="lgE" role="alert" style="color:#c0392b;min-height:1.5em;margin:10px 0"></p>
        <button class="btn y" type="submit">دخول</button></div></form>`;
      document.body.append(o);
      const $ = id => o.querySelector("#" + id), B = o.querySelector("button");
      $("lgE").textContent = API ? msg : "الموقع بعد ما انربط بالشيت.";
      if (auth) { $("lgK").value = auth.key || ""; $("lgN").value = auth.name || ""; }
      $("lgK").focus();
      o.querySelector("form").onsubmit = async ev => {
        ev.preventDefault(); if (!API) return;
        const key = $("lgK").value.trim(), name = $("lgN").value.trim(); if (!key || !name) return;
        B.disabled = true; B.textContent = "جارٍ الدخول…"; $("lgE").textContent = "";
        try {
          info = await raw("auth", {}, key); auth = { key, name };
          try { localStorage.setItem(LS, JSON.stringify(auth)); } catch (e) {}
          o.remove(); addLogout(); done();
        } catch (e) {
          $("lgE").textContent = e.code === "bad_key" ? "الرمز غلط." : e.code === "no_key" ? "الرمز السري بعد ما انضاف بالسكربت (Script Properties باسم KEY)." : "ما كدرت أتصل بالشيت. حاولي مرة ثانية.";
        } finally { B.disabled = false; B.textContent = "دخول"; }
      };
    });
  }
  function addLogout() {
    const p = document.createElement("p"); p.style.cssText = "text-align:center;margin:0 0 24px";
    const b = document.createElement("button"); b.className = "chip"; b.textContent = "خروج من هذا الجهاز";
    b.onclick = logout; p.append(b); document.body.append(p);
  }

  /* ---------- البيانات ---------- */
  const docSnap = (id, v) => ({ id, exists: v !== undefined && v !== null, data: () => v == null ? undefined : clone(v) });
  function emit(col) {
    const m = store[col]; if (!m) return;
    const snap = { metadata: { fromCache: false }, docs: [...m].map(([id, v]) => docSnap(id, v)) };
    subs[col].forEach(s => { try { s.cb(snap); } catch (e) { console.error(e); } });
  }
  let syncP = null;
  function sync() { return syncP || (syncP = doSync().finally(() => { syncP = null; })); }
  async function doSync() {
    const seen = writes, r = await call("sync", { rev });
    if (r.same) return;
    if (pending || seen !== writes) { return; } // أكو حفظ جاري: ننتظر المرة الجاية حتى ما نرجع بيانات قديمة
    rev = r.rev; store.meta = r.meta;
    ["schools", "bizc"].forEach(c => {
      const before = store[c] && JSON.stringify([...store[c]]);
      store[c] = new Map(r[c].map(d => { const { id, ...v } = d; return [id, v]; }));
      if (before !== JSON.stringify([...store[c]])) emit(c);
    });
  }
  setInterval(() => { if (info && store.schools && !document.hidden) sync().catch(console.warn); }, POLL);
  document.addEventListener("visibilitychange", () => { if (info && store.schools && !document.hidden) sync().catch(console.warn); });

  // كل عمليات الحفظ المتقاربة تروح بطلب واحد
  let queue = [], flushing = false, writes = 0;
  function enqueue(op) { pending++; writes++; return new Promise((ok, no) => { queue.push({ op, ok, no }); setTimeout(flush, 0); }); }
  async function flush() {
    if (flushing) return; flushing = true;
    while (queue.length) {
      const part = queue.splice(0, 50), touched = new Set();
      try {
        const r = await call("batch", { ops: part.map(p => p.op) });
        part.forEach((p, i) => {
          const res = r.results[i], { col, id } = p.op;
          if (res.error) { touched.add(col); p.no(new ApiError(res.error)); return; }
          if (col === "meta") store.meta[id] = res.doc;
          else if (store[col]) { if (res.doc) store[col].set(id, res.doc); else store[col].delete(id); touched.add(col); }
          p.ok();
        });
      } catch (e) { part.forEach(p => { touched.add(p.op.col); p.no(e); }); }
      pending -= part.length;
      // إذا فشل الحفظ ترجع الشاشة للبيانات الحقيقية
      touched.forEach(c => { if (subs[c]) emit(c); });
    }
    flushing = false;
  }
  // نرسل النسخة اللي كانت عدنا حتى السكربت ما يمسح اتصال انضاف من جهاز ثاني
  function baseOf(col, id, v) {
    const cur = store[col] && store[col].get && store[col].get(id), b = {};
    ["calls", "appts"].forEach(k => { if (v[k]) b[k] = (cur && cur[k]) || []; });
    return b;
  }
  const newId = () => { const a = crypto.getRandomValues(new Uint8Array(20)), c = "abcdefghijklmnopqrstuvwxyz0123456789"; return "m" + [...a].slice(1).map(x => c[x % 36]).join(""); };
  function biz() { return bizP || (bizP = call("biz", {}).then(r => r.rows).catch(e => { bizP = null; throw e; })); }

  function ref(col, id) {
    if (col === "bizdata") return {
      id,
      async get() { if (id !== "c0") return docSnap(id, null); const rows = await biz(); return docSnap(id, rows.length ? { rows } : null); },
      async set(v) { if (id === "meta") return; await call("setBiz", { first: id === "c0", rows: v.rows }); bizP = null; }
    };
    return {
      id,
      async get() { if (!store.schools) await sync(); return docSnap(id, col === "meta" ? store.meta[id] : store[col].get(id)); },
      set: v => enqueue({ col, id, type: "set", data: clone(v), base: baseOf(col, id, v) }),
      update: v => enqueue({ col, id, type: "update", data: clone(v), base: baseOf(col, id, v) }),
      delete: () => enqueue({ col, id, type: "delete" })
    };
  }
  const db = {
    doc(p) { const [c, id] = p.split("/"); return ref(c, id); },
    collection(col) {
      const q = {
        doc: id => ref(col, id || newId()), limit: () => q,
        onSnapshot(cb, err) {
          const s = { cb }; subs[col].push(s);
          if (store[col]) setTimeout(() => emit(col), 0); else sync().catch(e => err && err(e));
          return () => { subs[col] = subs[col].filter(x => x !== s); };
        }
      };
      return q;
    }
  };

  /* ---------- باقي الخدمات ---------- */
  const mcp = { async callTool(_s, tool, a) {
    if (tool !== "download_file_content") throw new ApiError("unsupported");
    return { payload: (await call("csv", { file: a.fileId })).csv };
  } };
  function myId() {
    const n = (auth.name || "").trim().toLowerCase();
    const known = Object.entries(info.users || {}).find(([, names]) => names.some(x => x.toLowerCase() === n));
    return known ? known[0] : "n:" + auth.name.trim();
  }
  const user = {
    id: async () => myId(), isOwner: async () => true,
    profiles: async ids => Object.fromEntries(ids.map(i => [i, { name: i.startsWith("n:") ? i.slice(2) : ((info.users || {})[i] || [""])[0] }]))
  };
  const downloads = { async save({ filename, data }) {
    const a = document.createElement("a"), u = URL.createObjectURL(new Blob([data], { type: "text/plain;charset=utf-8" }));
    a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 10000);
  } };
  const report = { write: tabs => call("report", { tabs }) };
  window.claude = { async use(name) { await login(); return { db, mcp, user, downloads, report }[name] || null; } };
})();
