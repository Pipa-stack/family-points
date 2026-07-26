/* Family Points — cliente.
   Cada familia tiene un código (FAM-XXXXXXXX). El estado vive en el servidor y
   se comparte con quien tenga el enlace.

   Guardado por operación: cada turno se añade/edita/borra por separado contra
   el servidor (endpoints granulares), así dos móviles editando a la vez no se
   pisan. Las reglas/miembros/peques se guardan juntos (se editan poco). Todo
   se cachea en localStorage para arrancar rápido y aguantar cortes de red. */
(() => {
  "use strict";

  // Colores de miembro (ver DESIGN.md). Los dos primeros NO usan el terracota
  // de marca, para que el color de una persona no se confunda con una acción.
  const PALETTE = ["var(--accent-1)", "var(--accent-2)", "var(--accent-3)", "var(--accent-4)", "var(--accent-5)", "var(--accent-6)"];
  const PALETTE_HEX = ["#7d4a6b", "#2f6f5e", "#e2593a", "#c98a16", "#2c7a8c", "#a64b3a"];

  // ---- avatares pixel-art (cara + pelo; la camiseta usa el color del miembro) ----
  const AVATAR_STYLES = [
    { skin: "#f4c9a6", hair: "#4a3222", type: "short" },
    { skin: "#f6cdae", hair: "#6d3b2a", type: "long" },
    { skin: "#f8d9bd", hair: "#f4c150", type: "short" },
    { skin: "#c68642", hair: "#2b2b3a", type: "curly" },
    { skin: "#ffdbac", hair: "#e0a05a", type: "short", bow: true },
    { skin: "#e8b98a", hair: "#3a3a44", type: "long" },
    { skin: "#f4c9a6", hair: "#9a9a9a", type: "short" },
    { skin: "#d9a066", hair: "#5a3a1a", type: "curly" },
  ];
  const avatarIdx = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.floor(n) % AVATAR_STYLES.length : d; };

  function avatarDataUri(styleIndex, shirtHex) {
    const s = AVATAR_STYLES[((styleIndex % AVATAR_STYLES.length) + AVATAR_STYLES.length) % AVATAR_STYLES.length];
    const R = (x, y, w, h, f) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}"/>`;
    const H = s.hair;
    let hair = R(4, 1, 8, 1, H) + R(3, 2, 10, 2, H);
    if (s.type === "long") hair += R(3, 3, 1, 8, H) + R(12, 3, 1, 8, H);
    else if (s.type === "curly") hair = R(3, 1, 10, 1, H) + R(2, 2, 12, 2, H) + R(3, 3, 1, 3, H) + R(12, 3, 1, 3, H);
    else hair += R(3, 3, 1, 2, H) + R(12, 3, 1, 2, H);
    if (s.bow) hair += R(2, 1, 2, 2, "#ff5d8f") + R(1, 2, 1, 1, "#e0447a");
    const body = R(4, 3, 8, 8, s.skin) + R(6, 5, 1, 2, "#2b2b3a") + R(9, 5, 1, 2, "#2b2b3a") +
      R(6, 8, 4, 1, "#b0574d") + R(6, 11, 4, 2, s.skin) + R(2, 13, 12, 3, shirtHex);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">${hair}${body}</svg>`;
    return "data:image/svg+xml," + encodeURIComponent(svg);
  }
  const avatarImg = (styleIndex, shirtHex, size) => el("img", { className: "avatar", src: avatarDataUri(styleIndex, shirtHex), alt: "", width: size, height: size });
  const LAST_KEY = "family-points:last";
  const PERIOD_KEY = "family-points:period";
  const cacheKey = (code) => "family-points:cache:" + code;
  const meKey = (code) => "family-points:me:" + code;

  // ---- utilidades ------------------------------------------------------
  const $ = (sel) => document.querySelector(sel);
  const uid = () => Math.random().toString(36).slice(2, 9);
  const todayISO = () => new Date().toLocaleDateString("sv-SE");
  const numOr = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  const fmt = (n) => (Math.round(n * 100) / 100).toLocaleString("es-ES");
  const unit = (n) => (n === 1 ? "pt" : "pts");
  // Las reglas de cálculo viven en points.js (mismo módulo que prueban los tests).
  const P = window.Points;
  const { isTime, isDate, toMin, crossesMidnight } = P;

  const el = (tag, props = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      // Claves con guion (data-label, aria-label) son atributos, no propiedades.
      if (k.includes("-")) node.setAttribute(k, v);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null) node.append(c);
    return node;
  };

  // ---- estado ----------------------------------------------------------
  let state = null;
  let familyCode = null;
  let lastSyncedAt = null;
  let meId = null;
  let period = localStorage.getItem(PERIOD_KEY) || "all";
  let pollTimer = null;
  let editingId = null; // turno con el editor abierto en el cuaderno

  // cola de guardado
  const dirtyShiftIds = new Set();
  const pendingDeletes = new Set();
  let shiftTimer = null;
  let configTimer = null;
  let deleteTimer = null;
  let configDirty = false;
  let configSeq = 0; // sube con cada cambio de ajustes; detecta ediciones durante el envío
  let flushing = false;
  let deleting = false;
  let configFlushing = false;

  function defaultState() {
    return {
      settings: { pointsPerHour: 1, dayStart: "06:00", dayEnd: "22:00", perChild: false },
      members: [{ id: uid(), name: "Papá", avatar: 0 }, { id: uid(), name: "Mamá", avatar: 1 }],
      children: [{ id: uid(), name: "Peque", avatar: 2 }],
      shifts: [],
    };
  }

  function normalize(data) {
    const base = defaultState();
    const s = data && typeof data === "object" ? data : {};
    const members = Array.isArray(s.members) && s.members.length
      ? s.members.map((m) => ({ id: m.id || uid(), name: String(m.name || "").slice(0, 24) || "Sin nombre", avatar: avatarIdx(m.avatar, 0) }))
      : base.members;
    const firstId = members[0] ? members[0].id : "";
    return {
      settings: {
        pointsPerHour: numOr(s.settings?.pointsPerHour, 1),
        dayStart: isTime(s.settings?.dayStart) ? s.settings.dayStart : "06:00",
        dayEnd: isTime(s.settings?.dayEnd) ? s.settings.dayEnd : "22:00",
        perChild: !!s.settings?.perChild,
      },
      members,
      children: Array.isArray(s.children) ? s.children.map((c) => ({ id: c.id || uid(), name: String(c.name || "").slice(0, 24) || "Peque", avatar: avatarIdx(c.avatar, 2) })) : [],
      shifts: Array.isArray(s.shifts)
        ? s.shifts.map((sh) => ({
            id: sh.id || uid(),
            date: isDate(sh.date) ? sh.date : todayISO(),
            memberId: sh.memberId || firstId,
            start: isTime(sh.start) ? sh.start : "",
            end: isTime(sh.end) ? sh.end : "",
            kids: Number.isFinite(sh.kids) ? sh.kids : null,
            note: String(sh.note || "").slice(0, 120),
            // Puntos congelados al apuntarlo (null = turno viejo, se calcula en vivo).
            points: Number.isFinite(sh.points) && sh.points >= 0 ? sh.points : null,
            rule: sh.rule && typeof sh.rule === "object" ? sh.rule : null,
          }))
        : [],
    };
  }

  // ---- API -------------------------------------------------------------
  async function apiFetch(url, opts) {
    const res = await fetch(url, opts);
    if (res.status === 304) return null; // ETag: no ha cambiado nada
    if (!res.ok) { const e = new Error("http_" + res.status); e.status = res.status; throw e; }
    return res.json();
  }
  const jsonPost = (url, body, method = "POST") => apiFetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const API = {
    create: () => apiFetch("/api/family", { method: "POST" }),
    // Con etag, el servidor responde 304 (y apiFetch devuelve null) si no hay novedades.
    get: (code, etag) => apiFetch("/api/family/" + encodeURIComponent(code), etag ? { headers: { "If-None-Match": '"' + etag + '"' } } : undefined),
    rotate: (code) => jsonPost("/api/family/" + encodeURIComponent(code) + "/rotate", {}),
    replace: (code, data) => jsonPost("/api/family/" + encodeURIComponent(code), { data }, "PUT"),
    saveConfig: (code, cfg) => jsonPost("/api/family/" + encodeURIComponent(code) + "/config", cfg, "PUT"),
    upsertShift: (code, shift) => jsonPost("/api/family/" + encodeURIComponent(code) + "/shifts", { shift }),
    deleteShift: (code, id) => apiFetch("/api/family/" + encodeURIComponent(code) + "/shifts/" + encodeURIComponent(id), { method: "DELETE" }),
  };

  // ---- cálculo de puntos ----------------------------------------------
  // Los puntos se congelan al apuntar el turno: cambiar las reglas en Ajustes
  // afecta a los turnos nuevos, no reescribe el marcador de meses pasados.
  const nKids = () => state.children.length;
  const validHours = (shift) => P.shiftHours(shift, state.settings);
  const kidsFor = (shift) => P.kidsFor(shift, nKids());
  const shiftPoints = (shift) => P.shiftPoints(shift, state.settings, nKids());
  const freeze = (shift) => P.freeze(shift, state.settings, nKids());
  const isStale = (shift) => P.isStale(shift, state.settings, nKids());

  // Turnos anteriores a esta versión: se congelan con las reglas actuales la
  // primera vez que se abre la familia, y se suben en la misma cola de siempre.
  function freezeLegacyShifts() {
    let n = 0;
    for (const sh of state.shifts) {
      if (Number.isFinite(sh.points)) continue;
      freeze(sh);
      dirtyShiftIds.add(sh.id);
      n++;
    }
    return n;
  }

  const memberById = (id) => state.members.find((m) => m.id === id);
  const colorFor = (id) => { const i = state.members.findIndex((m) => m.id === id); return PALETTE[(i < 0 ? 0 : i) % PALETTE.length]; };
  const colorHexFor = (id) => { const i = state.members.findIndex((m) => m.id === id); return PALETTE_HEX[(i < 0 ? 0 : i) % PALETTE_HEX.length]; };

  // periodo -------------------------------------------------------------
  const inPeriod = (shift) => P.inPeriod(shift, period);
  // El periodo elegido manda en todo lo que se ve: marcador, tabla y CSV.
  // Se muestran del más reciente al más antiguo.
  const visibleShifts = () => state.shifts.filter(inPeriod).sort(byDateDesc);
  const byDateDesc = (a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1);
  const periodLabel = () => ({ week: "semana", month: "mes", all: "total" })[period] || "total";

  // ---- sincronización --------------------------------------------------
  function setSync(status) {
    const map = { saving: "Guardando…", saved: "Guardado", error: "Sin conexión" };
    const node = $("#sync-status");
    node.hidden = false;
    node.textContent = map[status] || "";
    node.className = "sync " + status;
  }
  // El cache guarda el estado Y lo que aún no se ha subido, para que un cierre
  // de pestaña sin conexión no se lleve por delante los cambios (ver activate).
  function cacheLocal() {
    if (!familyCode) return;
    try {
      localStorage.setItem(cacheKey(familyCode), JSON.stringify({
        state,
        pending: { shifts: [...dirtyShiftIds], deletes: [...pendingDeletes], config: configDirty },
      }));
    } catch {}
  }
  function readCache(code) {
    try {
      const raw = JSON.parse(localStorage.getItem(cacheKey(code)));
      if (!raw || typeof raw !== "object") return null;
      // Formato antiguo: solo el estado, sin cola pendiente.
      return raw.state ? raw : { state: raw, pending: { shifts: [], deletes: [], config: false } };
    } catch { return null; }
  }
  const hasPending = () => dirtyShiftIds.size > 0 || pendingDeletes.size > 0 || configDirty || flushing || deleting || configFlushing;
  function flushPending() {
    if (dirtyShiftIds.size) flushShifts();
    if (pendingDeletes.size) flushDeletes();
    if (configDirty) flushConfig();
  }

  function queueShift(id) {
    dirtyShiftIds.add(id);
    cacheLocal();
    setSync("saving");
    clearTimeout(shiftTimer);
    shiftTimer = setTimeout(flushShifts, 500);
  }
  async function flushShifts() {
    // Un solo bucle a la vez: si ya hay uno, se reintenta en cuanto termine.
    if (flushing) { clearTimeout(shiftTimer); shiftTimer = setTimeout(flushShifts, 500); return; }
    flushing = true; // evita que poll() sobrescriba mientras se sube un turno nuevo
    clearTimeout(shiftTimer);
    let ok = true;
    try {
      const ids = [...dirtyShiftIds];
      dirtyShiftIds.clear();
      for (const id of ids) {
        const sh = state.shifts.find((s) => s.id === id);
        if (!sh) continue; // se borró antes de guardar
        try { const r = await API.upsertShift(familyCode, sh); lastSyncedAt = r.updatedAt; }
        catch { ok = false; dirtyShiftIds.add(id); }
      }
    } finally { flushing = false; }
    cacheLocal();
    if (ok && !hasPending()) setSync("saved");
    else if (!ok) { setSync("error"); clearTimeout(shiftTimer); shiftTimer = setTimeout(flushShifts, 4000); }
  }

  function queueConfig() {
    configSeq++;
    configDirty = true;
    cacheLocal();
    setSync("saving");
    clearTimeout(configTimer);
    configTimer = setTimeout(flushConfig, 500);
  }
  async function flushConfig() {
    if (configFlushing) { clearTimeout(configTimer); configTimer = setTimeout(flushConfig, 500); return; }
    configFlushing = true;
    clearTimeout(configTimer);
    const seq = configSeq; // lo que estamos subiendo
    try {
      const r = await API.saveConfig(familyCode, { settings: state.settings, members: state.members, children: state.children });
      lastSyncedAt = r.updatedAt;
      // Si alguien tocó los ajustes mientras subía, sigue habiendo cambios sin guardar.
      if (seq === configSeq) configDirty = false;
      configFlushing = false;
      cacheLocal();
      if (configDirty) { clearTimeout(configTimer); configTimer = setTimeout(flushConfig, 500); }
      else if (!hasPending()) setSync("saved");
    } catch {
      configFlushing = false;
      setSync("error"); clearTimeout(configTimer); configTimer = setTimeout(flushConfig, 4000);
    }
  }

  function queueDelete(id) {
    pendingDeletes.add(id);
    cacheLocal();
    setSync("saving");
    flushDeletes();
  }
  async function flushDeletes() {
    // Sin este guard, cada borrado fallido dejaba vivo su propio bucle de
    // reintentos cada 4 s: N borrados sin conexión = N bucles en paralelo.
    if (deleting) return;
    deleting = true;
    clearTimeout(deleteTimer);
    let failed = false;
    try {
      while (pendingDeletes.size && !failed) {
        for (const id of [...pendingDeletes]) {
          try { const r = await API.deleteShift(familyCode, id); lastSyncedAt = r.updatedAt; pendingDeletes.delete(id); }
          catch (e) {
            if (e.status === 404) pendingDeletes.delete(id); // ya no existe
            else { failed = true; break; }
          }
        }
      }
    } finally { deleting = false; }
    cacheLocal();
    if (pendingDeletes.size === 0) { if (!hasPending()) setSync("saved"); }
    else { setSync("error"); clearTimeout(deleteTimer); deleteTimer = setTimeout(flushDeletes, 4000); }
  }
  async function replaceRemote() {
    // Sobrescritura intencionada (importar / vaciar): lo que hubiera en cola ya
    // no aplica, porque se refiere a turnos que dejan de existir.
    clearTimeout(shiftTimer); clearTimeout(configTimer); clearTimeout(deleteTimer);
    dirtyShiftIds.clear(); pendingDeletes.clear(); configDirty = false;
    cacheLocal(); setSync("saving");
    try { const r = await API.replace(familyCode, state); lastSyncedAt = r.updatedAt; cacheLocal(); setSync("saved"); }
    catch { setSync("error"); }
  }

  function startPolling() { stopPolling(); pollTimer = setInterval(poll, 6000); }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }
  function isEditing() {
    const a = document.activeElement;
    return a && ["INPUT", "SELECT", "TEXTAREA"].includes(a.tagName) && a.closest("#app, #settings-overlay");
  }
  async function poll() {
    if (document.hidden || hasPending() || isEditing() || !familyCode) return;
    try {
      const res = await API.get(familyCode, lastSyncedAt);
      if (res && res.updatedAt !== lastSyncedAt) {
        state = normalize(res.data);
        lastSyncedAt = res.updatedAt;
        cacheLocal();
        renderAll();
        if (!$("#settings-overlay").hidden) renderSettings();
        setSync("saved");
      }
    } catch {}
  }

  // ---- render: marcador ------------------------------------------------
  function renderPeriodControl() {
    document.querySelectorAll("#period-control button").forEach((b) => {
      b.classList.toggle("active", b.dataset.period === period);
      b.setAttribute("aria-pressed", b.dataset.period === period ? "true" : "false");
    });
  }

  function renderScoreboard() {
    const board = $("#scoreboard");
    board.innerHTML = "";
    const visible = visibleShifts();
    const totals = state.members.map((m) => {
      const mine = visible.filter((s) => s.memberId === m.id);
      return { member: m, points: mine.reduce((a, s) => a + shiftPoints(s), 0), count: mine.length };
    });
    const max = Math.max(0, ...totals.map((t) => t.points));
    for (const t of totals) {
      const isLeader = max > 0 && t.points === max;
      const isMe = t.member.id === meId;
      const card = el("div", { className: "score-card" + (isLeader ? " leader" : "") + (isMe ? " me" : "") });
      card.style.setProperty("--chip", colorFor(t.member.id));
      // Retratos a 44px: son los adultos, no mascotas de recompensa (DESIGN.md).
      const who = el("div", { className: "who" }, [avatarImg(t.member.avatar || 0, colorHexFor(t.member.id), 44), document.createTextNode(t.member.name)]);
      if (isMe) who.append(el("span", { className: "me-tag" }, "· tú"));
      card.append(
        who,
        el("div", { className: "points" }, [document.createTextNode(fmt(t.points)), el("span", { className: "unit" }, " " + unit(t.points))]),
        el("div", { className: "sub" }, `${t.count} ${t.count === 1 ? "turno" : "turnos"}`),
      );
      if (isLeader) card.append(el("div", { className: "crown", title: "En cabeza" }, "👑"));
      board.append(card);
    }
    renderGap(totals);
    renderPeriodControl();
    renderMeSelect();
  }

  // Lo útil no es el total, sino cuánto os separa y a quién le toca.
  function renderGap(totals) {
    const node = $("#score-gap");
    const sorted = [...totals].sort((a, b) => b.points - a.points);
    const top = sorted[0], bottom = sorted[sorted.length - 1];
    if (sorted.length < 2 || !top || top.points === 0) { node.hidden = true; return; }
    node.hidden = false;
    const diff = top.points - bottom.points;
    if (diff === 0) { node.textContent = `Vais empatados a ${fmt(top.points)} pts 🤝`; return; }
    const turno = bottom.member.id === meId ? "Te toca a ti" : `Le toca a ${bottom.member.name}`;
    node.textContent = `${top.member.name} va ${fmt(diff)} pts por delante · ${turno} 💪`;
  }

  function renderMeSelect() {
    const sel = $("#me-select");
    if (!sel) return;
    // El miembro elegido puede haber desaparecido (lo quitaron en otro móvil).
    if (meId && !state.members.some((m) => m.id === meId)) {
      meId = null;
      localStorage.removeItem(meKey(familyCode));
    }
    sel.innerHTML = "";
    sel.append(el("option", { value: "", textContent: "Elige quién eres" }));
    for (const m of state.members) sel.append(el("option", { value: m.id, textContent: m.name, selected: m.id === meId }));
    sel.value = meId || "";
    sel.classList.toggle("needs-pick", !meId); // empuja a elegirte para activar el "· tú"
  }

  // ---- render: el cuaderno ---------------------------------------------
  // En reposo cada turno es una línea legible; los campos solo aparecen al
  // abrirla. Ver "El patrón cuaderno" en DESIGN.md.
  function renderTable() {
    const body = $("#shifts-list");
    body.innerHTML = "";
    const shifts = visibleShifts();
    $("#empty-state").hidden = shifts.length > 0;
    // Distingue "no hay nada" de "no hay nada en este periodo".
    $("#empty-none").hidden = state.shifts.length > 0;
    $("#empty-period").hidden = state.shifts.length === 0;
    // Agrupados por día, del más reciente al más antiguo.
    let lastDate = null;
    for (const shift of shifts) {
      if (shift.date !== lastDate) { body.append(dayHeader(shift.date, shifts)); lastDate = shift.date; }
      body.append(renderRow(shift));
    }
  }

  function dayHeader(date, shifts) {
    const pts = shifts.filter((s) => s.date === date).reduce((a, s) => a + shiftPoints(s), 0);
    return el("div", { className: "day-head", "data-day": date }, [
      el("span", { className: "day-name", textContent: dayLabel(date) }),
      el("span", { className: "day-pts", textContent: `${fmt(pts)} ${unit(pts)}` }),
    ]);
  }

  function dayLabel(date) {
    if (date === todayISO()) return "Hoy";
    const ayer = new Date(); ayer.setDate(ayer.getDate() - 1);
    if (date === ayer.toLocaleDateString("sv-SE")) return "Ayer";
    const t = new Date(date + "T12:00:00").toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  // Sustituye una sola línea (y el total de su día) en vez de rehacer el cuaderno.
  function replaceRow(shift) {
    const old = $("#shifts-list").querySelector(`[data-id="${CSS.escape(shift.id)}"]`);
    if (!old) return renderTable();
    old.replaceWith(renderRow(shift));
  }
  function refreshDay(date) {
    const head = $("#shifts-list").querySelector(`[data-day="${CSS.escape(date)}"]`);
    if (head) head.replaceWith(dayHeader(date, visibleShifts()));
  }

  const renderRow = (shift) => (editingId === shift.id ? renderEditor(shift) : renderEntry(shift));

  function openEditor(id) { editingId = id; renderTable(); focusShift(id); }
  function closeEditor() {
    const id = editingId;
    editingId = null;
    if (!id) return;
    const sh = state.shifts.find((s) => s.id === id);
    if (sh) replaceRow(sh); else renderTable();
  }

  // Texto de la línea en reposo: "09:00 – 13:00" / "09:00 – …" si sigue abierto.
  function whenText(shift) {
    if (!isTime(shift.start)) return "Sin horas";
    return isTime(shift.end) ? `${shift.start} – ${shift.end}` : `${shift.start} – …`;
  }

  function renderEntry(shift) {
    const pts = shiftPoints(shift);
    const stale = isStale(shift);
    const row = el("button", {
      type: "button",
      className: "entry" + (pts === 0 ? " zero" : "") + (stale ? " stale" : ""),
      "data-id": shift.id,
      "aria-label": `Editar turno de ${memberById(shift.memberId)?.name || "sin asignar"}, ${whenText(shift)}, ${fmt(pts)} ${unit(pts)}`,
    });
    row.style.setProperty("--who", colorFor(shift.memberId));

    const when = el("span", { className: "when", textContent: whenText(shift) });
    if (crossesMidnight(shift)) {
      when.append(el("span", { className: "overnight", title: "El turno acaba al día siguiente", textContent: " 🌙" }));
    }
    const bits = [memberById(shift.memberId)?.name || "sin asignar"];
    const hours = validHours(shift);
    if (isTime(shift.start) && isTime(shift.end)) {
      if (toMin(shift.end) === toMin(shift.start)) bits.push("entrada = salida");
      else if (hours === 0) bits.push("fuera de horario");
      else bits.push(fmt(hours) + " h");
    }
    if (state.settings.perChild) bits.push(kidsFor(shift) + " peques");
    if (shift.note) bits.push(shift.note);

    const ptsNode = el("span", { className: "pts" }, [
      document.createTextNode(fmt(pts)),
      el("small", { textContent: " " + unit(pts) }),
    ]);
    if (shift.rule) ptsNode.title = ruleText(shift) + (stale ? " · las reglas han cambiado desde entonces" : "");

    row.append(
      el("span", { className: "dot" }),
      el("span", { className: "txt" }, [when, el("span", { className: "meta", textContent: bits.join(" · ") })]),
      ptsNode,
    );
    row.addEventListener("click", () => openEditor(shift.id));
    return row;
  }

  const editField = (label, node, wide) => el("label", { className: "edit-field" + (wide ? " wide" : "") }, [el("span", { textContent: label }), node]);

  function renderEditor(shift) {
    const box = el("div", { className: "entry-edit", "data-id": shift.id });
    box.style.setProperty("--who", colorFor(shift.memberId));

    const sel = el("select", { className: "cell-select", "aria-label": "Quién se queda" });
    for (const m of state.members) sel.append(el("option", { value: m.id, textContent: m.name, selected: m.id === shift.memberId }));
    if (shift.memberId && !state.members.some((m) => m.id === shift.memberId)) {
      sel.append(el("option", { value: shift.memberId, textContent: "— sin asignar —", selected: true }));
    }
    sel.value = shift.memberId;
    sel.addEventListener("change", () => update(shift, "memberId", sel.value));

    const grid = el("div", { className: "edit-grid" }, [
      editField("Fecha", inputEl("date", shift.date, (v) => update(shift, "date", v), { "aria-label": "Fecha" })),
      editField("Quién se queda", sel),
      editField("Entrada", inputEl("time", shift.start, (v) => update(shift, "start", v), { "aria-label": "Hora de entrada" })),
      editField("Salida", inputEl("time", shift.end, (v) => update(shift, "end", v), { "aria-label": "Hora de salida" })),
    ]);
    if (state.settings.perChild) {
      grid.append(editField("Nº peques", inputEl("number", shift.kids != null ? shift.kids : "", (v) => update(shift, "kids", v === "" ? null : Math.max(0, parseInt(v, 10) || 0)), { min: "0", step: "1", placeholder: String(state.children.length || 1), "aria-label": "Número de peques" })));
    }
    grid.append(editField("Nota", inputEl("text", shift.note, (v) => update(shift, "note", v), { placeholder: "Opcional", maxLength: "120", "aria-label": "Nota" }), true));
    box.append(grid);

    const del = el("button", { className: "row-del", type: "button", title: "Borrar turno", "aria-label": "Borrar turno", textContent: "🗑️ Borrar" });
    del.addEventListener("click", () => {
      editingId = null;
      state.shifts = state.shifts.filter((s) => s.id !== shift.id);
      dirtyShiftIds.delete(shift.id);
      renderAll();
      queueDelete(shift.id);
    });
    const done = el("button", { className: "btn btn-sm", type: "button", textContent: "Listo" });
    done.addEventListener("click", closeEditor);
    box.append(el("div", { className: "edit-foot" }, [del, done]));
    return box;
  }

  function inputEl(type, value, onInput, extra = {}) {
    const input = el("input", Object.assign({ type, value: value ?? "", className: "cell-input" }, extra));
    input.addEventListener("change", () => onInput(input.value));
    return input;
  }
  function ruleText(shift) {
    const r = shift.rule;
    if (!r) return "";
    return `Calculado con ${fmt(r.rate)} ${r.rate === 1 ? "pt" : "pts"}/h y horario ${r.dayStart}–${r.dayEnd}` + (r.perChild ? ` × ${r.kids} peques` : "");
  }

  function update(shift, key, value) {
    shift[key] = value;
    freeze(shift); // editar un turno lo recalcula con las reglas de hoy
    renderScoreboard();
    // Cambiar la fecha puede sacar el turno del periodo visible o cambiarlo de
    // grupo; el resto de campos solo afectan a su línea y al total de su día.
    // Con el editor abierto no se toca la línea: se recompone al cerrarlo.
    if (key === "date") renderTable();
    else { if (editingId !== shift.id) replaceRow(shift); refreshDay(shift.date); }
    queueShift(shift.id);
  }

  // Crea un turno, lo pinta y deja el foco listo para escribir.
  function newShift(props) {
    const last = state.shifts[state.shifts.length - 1];
    // Repite la fecha del último turno, salvo que caiga fuera del periodo que
    // se está viendo: si no, la fila recién creada no aparecería.
    const sh = Object.assign(
      { id: uid(), date: last && inPeriod(last) ? last.date : todayISO(), memberId: meId || state.members[0]?.id || "", start: "", end: "", kids: null, note: "" },
      props,
    );
    freeze(sh);
    state.shifts.push(sh);
    renderAll();
    queueShift(sh.id);
    return sh;
  }

  function focusShift(id, sel) {
    $("#shifts-list").querySelector(`[data-id="${CSS.escape(id)}"]`)?.querySelector(sel || "input")?.focus();
  }

  // Un turno nuevo se crea con el editor abierto: no hay nada que leer todavía.
  function addShift() { openEditor(newShift({}).id); }

  // Hora actual redondeada a 5 minutos, que es como se apunta de verdad.
  function nowHHMM() {
    const d = new Date();
    d.setMinutes(Math.round(d.getMinutes() / 5) * 5, 0, 0);
    return d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", hour12: false });
  }

  // Turno de hoy tuyo (o del primer miembro) empezado y sin cerrar.
  function openShift() {
    const who = meId || state.members[0]?.id;
    return state.shifts.find((s) => s.date === todayISO() && s.memberId === who && isTime(s.start) && !isTime(s.end));
  }

  // Un solo botón para el flujo real: lo abro al empezar, lo cierro al volver.
  function toggleNow() {
    const abierto = openShift();
    if (abierto) {
      update(abierto, "end", nowHHMM());
      toast(`Turno cerrado: ${abierto.start}–${abierto.end} · ${fmt(shiftPoints(abierto))} pts`);
    } else {
      const sh = newShift({ date: todayISO(), start: nowHHMM(), end: "" });
      toast("Turno empezado a las " + sh.start);
    }
    renderNowButton();
  }

  function renderNowButton() {
    const b = $("#btn-now");
    if (!b) return;
    const abierto = openShift();
    b.textContent = abierto ? `⏹ Termino ahora (desde ${abierto.start})` : "⏱ Empiezo ahora";
    b.classList.toggle("running", !!abierto);
  }

  // ---- ajustes ---------------------------------------------------------
  function openSettings() { renderSettings(); $("#settings-overlay").hidden = false; }
  function closeSettings() { $("#settings-overlay").hidden = true; }

  function renderSettings() {
    $("#set-points-per-hour").value = state.settings.pointsPerHour;
    $("#set-day-start").value = state.settings.dayStart;
    $("#set-day-end").value = state.settings.dayEnd;
    $("#set-perchild").checked = state.settings.perChild;
    renderRecalcHint();
    renderMembersEditor();
    renderChildrenEditor();
  }

  function renderRecalcHint() {
    const n = state.shifts.filter(isStale).length;
    $("#btn-recalc").disabled = n === 0;
    $("#recalc-hint").textContent = n === 0 ? "Todos los turnos apuntados usan estas reglas."
      : n === 1 ? "1 turno se apuntó con reglas distintas y conserva sus puntos."
      : `${n} turnos se apuntaron con reglas distintas y conservan sus puntos.`;
  }

  // Aplicar las reglas nuevas al histórico es una decisión explícita: por
  // defecto los turnos ya apuntados no se tocan.
  function recalcAll() {
    const afectados = state.shifts.filter(isStale);
    if (!afectados.length) return toast("Ya está todo con las reglas actuales");
    const n = afectados.length;
    if (!confirm(`Se ${n === 1 ? "recalculará 1 turno" : `recalcularán ${n} turnos`} con las reglas actuales y el marcador cambiará. ¿Continuar?`)) return;
    for (const sh of afectados) { freeze(sh); dirtyShiftIds.add(sh.id); }
    queueShift(afectados[0].id);
    renderAll(); renderSettings();
    toast(n === 1 ? "1 turno recalculado" : `${n} turnos recalculados`);
  }

  function renderMembersEditor() {
    const ul = $("#members-list");
    ul.innerHTML = "";
    state.members.forEach((m) => {
      const avBtn = el("button", { className: "avatar-btn", type: "button", title: "Cambiar avatar", "aria-label": "Cambiar avatar de " + m.name });
      avBtn.append(avatarImg(m.avatar || 0, colorHexFor(m.id), 32));
      avBtn.addEventListener("click", () => { m.avatar = ((m.avatar || 0) + 1) % AVATAR_STYLES.length; queueConfig(); renderScoreboard(); renderMembersEditor(); });
      const input = el("input", { type: "text", value: m.name, maxLength: "24", "aria-label": "Nombre del miembro" });
      input.addEventListener("change", () => { m.name = input.value.trim().slice(0, 24) || "Sin nombre"; input.value = m.name; queueConfig(); renderScoreboard(); renderTable(); });
      const del = el("button", { className: "row-del", textContent: "🗑️", title: "Quitar miembro", "aria-label": "Quitar miembro" });
      del.addEventListener("click", () => {
        if (state.members.length <= 1) return toast("Debe haber al menos un miembro");
        if (state.shifts.some((s) => s.memberId === m.id) && !confirm(`"${m.name}" tiene turnos apuntados. ¿Quitarlo igualmente? (esos turnos quedarán "sin asignar")`)) return;
        state.members = state.members.filter((x) => x.id !== m.id);
        if (meId === m.id) { meId = null; localStorage.removeItem(meKey(familyCode)); }
        queueConfig(); renderAll(); renderSettings();
      });
      ul.append(el("li", {}, [avBtn, input, del]));
    });
  }

  function renderChildrenEditor() {
    const ul = $("#children-list");
    ul.innerHTML = "";
    state.children.forEach((c, i) => {
      const avBtn = el("button", { className: "avatar-btn", type: "button", title: "Cambiar avatar", "aria-label": "Cambiar avatar de " + c.name });
      avBtn.append(avatarImg(c.avatar != null ? c.avatar : 2, PALETTE_HEX[i % PALETTE_HEX.length], 32));
      avBtn.addEventListener("click", () => { c.avatar = (((c.avatar != null ? c.avatar : 2) + 1)) % AVATAR_STYLES.length; queueConfig(); renderChildrenEditor(); });
      const input = el("input", { type: "text", value: c.name, maxLength: "24", "aria-label": "Nombre del peque" });
      input.addEventListener("change", () => { c.name = input.value.trim().slice(0, 24) || "Peque"; input.value = c.name; queueConfig(); });
      const del = el("button", { className: "row-del", textContent: "🗑️", title: "Quitar peque", "aria-label": "Quitar peque" });
      del.addEventListener("click", () => { state.children = state.children.filter((x) => x.id !== c.id); queueConfig(); renderChildrenEditor(); renderAll(); });
      ul.append(el("li", {}, [avBtn, input, del]));
    });
  }

  // ---- import / export -------------------------------------------------
  function exportJSON() { download(`family-points-${familyCode}-${todayISO()}.json`, JSON.stringify(state, null, 2), "application/json"); toast("Datos exportados"); }

  // Excel interpreta como fórmula cualquier celda que empiece por = + - @ (las
  // comillas no lo evitan), así que esas se marcan como texto con un apóstrofo.
  function csvCell(v) {
    const s = String(v ?? "");
    return `"${(/^[=+\-@\t\r]/.test(s) ? "'" + s : s).replace(/"/g, '""')}"`;
  }

  function exportCSV() {
    const head = ["Fecha", "Quién se queda", "Entrada", "Salida", "Nº peques", "Horas válidas", "Puntos", "Nota"];
    const rows = visibleShifts().map((s) => [
      s.date, memberById(s.memberId)?.name || "(sin asignar)", s.start, s.end,
      state.settings.perChild ? kidsFor(s) : "",
      fmt(validHours(s)), fmt(shiftPoints(s)), s.note || "",
    ]);
    const csv = [head, ...rows].map((r) => r.map(csvCell).join(";")).join("\r\n");
    download(`family-points-${familyCode}-${periodLabel()}-${todayISO()}.csv`, "﻿" + csv, "text/csv");
    toast(`Excel (CSV) exportado (${periodLabel()})`);
  }

  function download(name, content, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = el("a", { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function importJSON(file) {
    if (!confirm("Importar REEMPLAZARÁ todos los datos actuales de esta familia. ¿Continuar?")) return;
    const reader = new FileReader();
    reader.onload = () => {
      try { state = normalize(JSON.parse(reader.result)); renderAll(); replaceRemote(); toast("Datos importados"); }
      catch { toast("Archivo no válido"); }
    };
    reader.readAsText(file);
  }

  function resetAll() {
    if (!confirm("Esto vaciará los turnos y ajustes de ESTA familia para todos. ¿Seguro?")) return;
    state = defaultState(); renderAll(); replaceRemote(); toast("Familia vaciada");
  }

  // ---- flujo de familia (gate) ----------------------------------------
  function codeFromUrl() {
    const m = location.pathname.match(/\/f\/([^/]+)/i);
    if (m) return decodeURIComponent(m[1]).toUpperCase();
    const q = new URLSearchParams(location.search).get("f");
    return q ? q.toUpperCase() : null;
  }

  function showGate(errorMsg) {
    stopPolling();
    $("#app").hidden = true;
    $("#gate").hidden = false;
    $("#btn-settings").hidden = true;
    $("#btn-home").hidden = true;
    $("#sync-status").hidden = true;
    const err = $("#gate-error");
    err.hidden = !errorMsg;
    if (errorMsg) err.textContent = errorMsg;
    // Botón para volver a la última familia (si la hay), así ver el inicio no pierde nada.
    const last = localStorage.getItem(LAST_KEY);
    const ret = $("#gate-return");
    ret.hidden = !last;
    if (last) ret.textContent = "↩︎ Volver a mi familia (" + last + ")";
  }

  function showApp() {
    $("#gate").hidden = true;
    $("#app").hidden = false;
    $("#btn-settings").hidden = false;
    $("#btn-home").hidden = false;
    $("#fb-code").textContent = familyCode;
    updateWindowHint();
    renderAll();
  }

  function activate(code, data, updatedAt) {
    familyCode = code;
    state = normalize(data);
    lastSyncedAt = updatedAt;
    meId = localStorage.getItem(meKey(familyCode));
    dirtyShiftIds.clear(); pendingDeletes.clear(); configDirty = false; flushing = false; deleting = false; configFlushing = false;
    const recovered = recoverPending(code);
    // Turnos anteriores a la versión con puntos congelados: se congelan ahora.
    const migrated = freezeLegacyShifts();
    localStorage.setItem(LAST_KEY, familyCode);
    cacheLocal();
    history.replaceState(null, "", "/f/" + familyCode);
    showApp();
    startPolling();
    if (recovered || migrated) { setSync("saving"); flushPending(); }
    else setSync("saved");
    if (recovered) toast("Recuperados cambios que quedaron sin guardar");
  }

  // Lo que este dispositivo dejó sin subir (por quedarse sin conexión) se
  // reaplica encima del estado del servidor en vez de descartarse. Como la API
  // es granular, esto no pisa lo que hayan hecho los demás.
  function recoverPending(code) {
    const cached = readCache(code);
    if (!cached) return false;
    const p = cached.pending || {};
    const local = normalize(cached.state);
    let found = false;
    for (const id of Array.isArray(p.shifts) ? p.shifts : []) {
      const sh = local.shifts.find((s) => s.id === id);
      if (!sh) continue;
      const i = state.shifts.findIndex((s) => s.id === id);
      if (i >= 0) state.shifts[i] = sh; else state.shifts.push(sh);
      dirtyShiftIds.add(id);
      found = true;
    }
    for (const id of Array.isArray(p.deletes) ? p.deletes : []) {
      state.shifts = state.shifts.filter((s) => s.id !== id);
      pendingDeletes.add(id);
      found = true;
    }
    if (p.config) {
      state.settings = local.settings;
      state.members = local.members;
      state.children = local.children;
      configSeq++; configDirty = true;
      found = true;
    }
    return found;
  }

  async function createFamily() {
    try { const res = await API.create(); activate(res.code, res.data, res.updatedAt); toast("Familia creada: " + res.code); }
    catch { showGate("No se pudo crear la familia. ¿Hay conexión?"); }
  }

  async function enterFamily(code, opts = {}) {
    code = String(code || "").trim().toUpperCase();
    if (!code) return showGate();
    try { const res = await API.get(code); activate(res.code, res.data, res.updatedAt); }
    catch (err) {
      if (err.status === 404) return showGate(opts.silent ? null : `No encontramos la familia "${code}". Revisa el código.`);
      const cached = readCache(code);
      if (cached) {
        // Sin conexión: se arranca con el cache y se conserva lo que quedó en
        // cola, para subirlo en cuanto vuelva la red (evento "online").
        familyCode = code; state = normalize(cached.state); lastSyncedAt = null; meId = localStorage.getItem(meKey(code));
        const p = cached.pending || {};
        dirtyShiftIds.clear(); pendingDeletes.clear();
        for (const id of Array.isArray(p.shifts) ? p.shifts : []) dirtyShiftIds.add(id);
        for (const id of Array.isArray(p.deletes) ? p.deletes : []) pendingDeletes.add(id);
        configDirty = !!p.config;
        history.replaceState(null, "", "/f/" + familyCode);
        showApp(); startPolling(); setSync("error");
        return;
      }
      showGate(opts.silent ? null : "Sin conexión. Inténtalo de nuevo.");
    }
  }

  // Ir al inicio (para ver la animación) SIN olvidar la familia: se guarda en
  // LAST_KEY para poder volver con un botón.
  function leaveFamily() {
    stopPolling();
    cacheLocal(); // deja la cola en el cache: al volver, activate() la recupera
    clearTimeout(shiftTimer); clearTimeout(configTimer); clearTimeout(deleteTimer);
    familyCode = null; state = null; lastSyncedAt = null; meId = null;
    dirtyShiftIds.clear(); pendingDeletes.clear(); configDirty = false; flushing = false;
    history.replaceState(null, "", "/");
    $("#gate-code").value = "";
    showGate();
  }

  // Si el enlace acaba donde no debe, esto lo invalida sin perder los datos.
  async function rotateCode() {
    if (hasPending()) return toast("Espera a que se guarden los cambios");
    if (!confirm("Se generará un código y un enlace nuevos para esta familia.\n\nEl enlace anterior dejará de funcionar y los demás tendrán que entrar con el nuevo. ¿Continuar?")) return;
    setSync("saving");
    try {
      const r = await API.rotate(familyCode);
      const anterior = familyCode;
      if (meId) localStorage.setItem(meKey(r.code), meId);
      localStorage.removeItem(meKey(anterior));
      localStorage.removeItem(cacheKey(anterior));
      familyCode = r.code;
      lastSyncedAt = r.updatedAt;
      localStorage.setItem(LAST_KEY, familyCode);
      cacheLocal();
      history.replaceState(null, "", "/f/" + familyCode);
      $("#fb-code").textContent = familyCode;
      setSync("saved");
      toast("Código nuevo: " + familyCode + " · comparte el enlace otra vez");
    } catch { setSync("error"); toast("No se pudo cambiar el código"); }
  }

  async function copyLink() {
    const url = location.origin + "/f/" + familyCode;
    try { await navigator.clipboard.writeText(url); toast("Enlace copiado 👍"); }
    catch { window.prompt("Copia el enlace de tu familia:", url); }
  }

  // ---- helpers UI ------------------------------------------------------
  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.hidden = true), 2200);
  }
  function updateWindowHint() { $("#hint-window").textContent = `${state.settings.dayStart}–${state.settings.dayEnd}`; }
  // renderRecalcHint entra aquí porque cambiar reglas, peques o turnos altera
  // cuántos turnos quedan desfasados, y el panel puede estar abierto.
  function renderAll() { updateWindowHint(); renderScoreboard(); renderTable(); renderNowButton(); renderRecalcHint(); }

  // ---- eventos ---------------------------------------------------------
  function bind() {
    $("#gate-create").addEventListener("click", createFamily);
    $("#gate-return").addEventListener("click", () => { const c = localStorage.getItem(LAST_KEY); if (c) enterFamily(c); });
    $("#gate-join").addEventListener("submit", (e) => { e.preventDefault(); enterFamily($("#gate-code").value); });

    $("#btn-home").addEventListener("click", leaveFamily);
    $("#btn-copy-link").addEventListener("click", copyLink);
    $("#me-select").addEventListener("change", (e) => {
      meId = e.target.value || null;
      if (meId) localStorage.setItem(meKey(familyCode), meId); else localStorage.removeItem(meKey(familyCode));
      renderScoreboard();
    });

    $("#period-control").addEventListener("click", (e) => {
      const b = e.target.closest("button[data-period]");
      if (!b) return;
      period = b.dataset.period;
      localStorage.setItem(PERIOD_KEY, period);
      renderAll(); // el periodo filtra también la tabla
    });

    $("#btn-add").addEventListener("click", addShift);
    $("#btn-now").addEventListener("click", toggleNow);
    $("#btn-recalc").addEventListener("click", recalcAll);
    $("#btn-settings").addEventListener("click", openSettings);
    $("#btn-close-settings").addEventListener("click", closeSettings);
    $("#settings-overlay").addEventListener("click", (e) => { if (e.target.id === "settings-overlay") closeSettings(); });

    $("#set-points-per-hour").addEventListener("change", (e) => { state.settings.pointsPerHour = numOr(e.target.value, 1); e.target.value = state.settings.pointsPerHour; queueConfig(); renderAll(); });
    $("#set-day-start").addEventListener("change", (e) => { if (isTime(e.target.value)) state.settings.dayStart = e.target.value; queueConfig(); renderAll(); });
    $("#set-day-end").addEventListener("change", (e) => { if (isTime(e.target.value)) state.settings.dayEnd = e.target.value; queueConfig(); renderAll(); });
    $("#set-perchild").addEventListener("change", (e) => { state.settings.perChild = e.target.checked; queueConfig(); renderAll(); });

    $("#btn-add-member").addEventListener("click", () => {
      const input = $("#new-member-name"); const name = input.value.trim().slice(0, 24);
      if (!name) return;
      state.members.push({ id: uid(), name }); input.value = ""; queueConfig(); renderAll(); renderMembersEditor();
    });
    $("#new-member-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#btn-add-member").click(); } });

    $("#btn-add-child").addEventListener("click", () => {
      const input = $("#new-child-name"); const name = input.value.trim().slice(0, 24);
      if (!name) return;
      state.children.push({ id: uid(), name }); input.value = ""; queueConfig(); renderChildrenEditor(); renderAll();
    });
    $("#new-child-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); $("#btn-add-child").click(); } });

    $("#btn-export-json").addEventListener("click", exportJSON);
    $("#btn-export-csv").addEventListener("click", exportCSV);
    $("#btn-import-json").addEventListener("click", () => $("#file-input").click());
    $("#file-input").addEventListener("change", (e) => { if (e.target.files[0]) importJSON(e.target.files[0]); e.target.value = ""; });
    $("#btn-rotate").addEventListener("click", rotateCode);
    $("#btn-reset").addEventListener("click", resetAll);

    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape") return;
      if (!$("#settings-overlay").hidden) return closeSettings();
      closeEditor();
    });
    window.addEventListener("online", () => { if (familyCode) flushPending(); });
  }

  // ---- init ------------------------------------------------------------
  async function boot() {
    bind();
    // PWA: instalable y capaz de abrir sin conexión (ver sw.js).
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const code = codeFromUrl() || localStorage.getItem(LAST_KEY);
    if (code) await enterFamily(code, { silent: true });
    else showGate();
  }

  boot();
})();
