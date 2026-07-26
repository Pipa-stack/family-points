/* Family Points — reglas de cálculo.

   Módulo puro y sin estado: las mismas funciones que usa el navegador se
   cargan en node desde los tests, así que lo que se prueba es exactamente lo
   que se ejecuta. No toca el DOM ni variables globales de la app. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Points = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const DAY = 1440;
  const isTime = (v) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  const isDate = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

  // Un turno cuya salida es anterior a la entrada acaba al día siguiente.
  const crossesMidnight = (shift) => isTime(shift.start) && isTime(shift.end) && toMin(shift.end) < toMin(shift.start);

  /* Horas del turno que caen dentro del horario válido. Tanto el turno
     (23:00 → 02:00) como el propio horario (22:00 → 06:00) pueden cruzar la
     medianoche; como el horario se repite cada día, se suma el solape con la
     ventana de ayer, la de hoy y la de mañana. */
  function validHours(shift, settings) {
    if (!isTime(shift.start) || !isTime(shift.end)) return 0;
    const s = toMin(shift.start);
    const e = toMin(shift.end) + (crossesMidnight(shift) ? DAY : 0);
    const ws = toMin(settings.dayStart);
    const we = toMin(settings.dayEnd) + (toMin(settings.dayEnd) < toMin(settings.dayStart) ? DAY : 0);
    let mins = 0;
    for (const k of [-DAY, 0, DAY]) mins += Math.max(0, Math.min(e, we + k) - Math.max(s, ws + k));
    return mins / 60;
  }

  // Peques a cargo en ese turno: el número apuntado a mano o, si no, los que
  // haya en la familia.
  const kidsFor = (shift, childCount) =>
    (Number.isFinite(shift.kids) && shift.kids > 0 ? shift.kids : (childCount || 1));

  // Cálculo en vivo con las reglas que se le pasen.
  function computePoints(shift, settings, childCount) {
    let pts = validHours(shift, settings) * settings.pointsPerHour;
    if (settings.perChild) pts *= kidsFor(shift, childCount);
    return Math.round(pts * 100) / 100;
  }

  /* Reglas con las que se calculó un turno. Se guardan junto a los puntos para
     que cambiar los ajustes no reescriba la historia y para poder explicar de
     dónde sale cada cifra. */
  function ruleFor(settings, childCount, shift) {
    return {
      rate: settings.pointsPerHour,
      dayStart: settings.dayStart,
      dayEnd: settings.dayEnd,
      perChild: !!settings.perChild,
      kids: settings.perChild ? kidsFor(shift, childCount) : null,
    };
  }

  // Puntos definitivos: los congelados al apuntar el turno; si el turno es
  // anterior a esta versión (aún sin congelar), se calculan en vivo.
  function shiftPoints(shift, settings, childCount) {
    return Number.isFinite(shift.points) ? shift.points : computePoints(shift, settings, childCount);
  }

  // Horas mostradas: las de las reglas congeladas si existen.
  function shiftHours(shift, settings) {
    return Number.isFinite(shift.points) && shift.rule
      ? validHours(shift, { dayStart: shift.rule.dayStart, dayEnd: shift.rule.dayEnd })
      : validHours(shift, settings);
  }

  // Congela puntos + reglas sobre el propio turno y lo devuelve.
  function freeze(shift, settings, childCount) {
    shift.points = computePoints(shift, settings, childCount);
    shift.rule = ruleFor(settings, childCount, shift);
    return shift;
  }

  // ¿Se calculó este turno con reglas distintas a las actuales?
  function isStale(shift, settings, childCount) {
    if (!Number.isFinite(shift.points)) return false;
    return Math.abs(shift.points - computePoints(shift, settings, childCount)) > 1e-9;
  }

  // periodo ------------------------------------------------------------
  function weekRange(now) {
    const day = (now.getDay() + 6) % 7; // 0 = lunes
    const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(now.getDate() - day);
    const end = new Date(start); end.setDate(start.getDate() + 6); end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  function inPeriod(shift, period, now) {
    if (period === "all" || !isDate(shift.date)) return true;
    const d = new Date(shift.date + "T12:00:00");
    now = now || new Date();
    if (period === "month") return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
    if (period === "week") { const { start, end } = weekRange(now); return d >= start && d <= end; }
    return true;
  }

  return { DAY, isTime, isDate, toMin, crossesMidnight, validHours, kidsFor, computePoints, ruleFor, shiftPoints, shiftHours, freeze, isStale, weekRange, inPeriod };
});
