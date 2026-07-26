/* Pruebas del cálculo de puntos. Cargan el MISMO public/points.js que usa el
   navegador, así que no hay riesgo de que la lógica probada se desvíe de la
   que se ejecuta. */
"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const P = require("../public/points.js");

const reglas = (dayStart, dayEnd, extra) => Object.assign({ pointsPerHour: 1, dayStart, dayEnd, perChild: false }, extra);
const turno = (start, end, extra) => Object.assign({ id: "t", date: "2026-07-20", start, end, kids: null }, extra);

test("horas válidas dentro de un horario diurno", () => {
  const s = reglas("06:00", "22:00");
  assert.equal(P.validHours(turno("09:00", "12:00"), s), 3);
  assert.equal(P.validHours(turno("05:00", "23:00"), s), 16, "recorta por los dos extremos");
  assert.equal(P.validHours(turno("20:00", "23:00"), s), 2, "recorta por el final del horario");
  assert.equal(P.validHours(turno("00:00", "05:00"), s), 0, "entero fuera del horario");
});

test("turnos que cruzan la medianoche", () => {
  const s = reglas("06:00", "22:00");
  assert.equal(P.crossesMidnight(turno("21:00", "01:00")), true);
  assert.equal(P.crossesMidnight(turno("09:00", "12:00")), false);
  assert.equal(P.validHours(turno("21:00", "01:00"), s), 1, "solo cuenta hasta las 22:00");
  assert.equal(P.validHours(turno("23:00", "07:00"), s), 1, "solo cuenta desde las 06:00");
  assert.equal(P.validHours(turno("23:00", "02:00"), s), 0, "de noche cerrada no cuenta nada");
});

test("horario nocturno (el propio horario cruza la medianoche)", () => {
  const s = reglas("22:00", "06:00");
  assert.equal(P.validHours(turno("23:00", "02:00"), s), 3, "turno dentro de la ventana nocturna");
  assert.equal(P.validHours(turno("21:00", "07:00"), s), 8, "turno que desborda la ventana");
  assert.equal(P.validHours(turno("10:00", "12:00"), s), 0, "turno de día con horario de noche");
  assert.equal(P.validHours(turno("20:00", "23:00"), s), 1, "solape parcial");
});

test("horas inválidas o sin duración dan cero", () => {
  const s = reglas("06:00", "22:00");
  assert.equal(P.validHours(turno("", ""), s), 0);
  assert.equal(P.validHours(turno("09:00", ""), s), 0);
  assert.equal(P.validHours(turno("25:00", "12:00"), s), 0);
  assert.equal(P.validHours(turno("10:00", "10:00"), s), 0, "entrada = salida no es un turno de 24 h");
});

test("multiplicador por peques", () => {
  const s = reglas("06:00", "22:00", { perChild: true });
  assert.equal(P.computePoints(turno("09:00", "12:00"), s, 2), 6, "usa los peques de la familia");
  assert.equal(P.computePoints(turno("09:00", "12:00", { kids: 3 }), s, 2), 9, "el número apuntado manda");
  assert.equal(P.computePoints(turno("09:00", "12:00", { kids: 0 }), s, 2), 6, "kids 0 cae al de la familia");
  assert.equal(P.computePoints(turno("09:00", "12:00"), s, 0), 3, "sin peques apuntados cuenta como 1");
  assert.equal(P.computePoints(turno("09:00", "12:00"), reglas("06:00", "22:00"), 5), 3, "sin perChild no multiplica");
});

test("los puntos por hora escalan el resultado", () => {
  assert.equal(P.computePoints(turno("09:00", "12:00"), reglas("06:00", "22:00", { pointsPerHour: 2.5 }), 1), 7.5);
  assert.equal(P.computePoints(turno("09:00", "09:30"), reglas("06:00", "22:00", { pointsPerHour: 3 }), 1), 1.5);
});

test("congelar guarda puntos y reglas, y sobreviven a un cambio de ajustes", () => {
  const s = reglas("06:00", "22:00");
  const t = P.freeze(turno("09:00", "12:00"), s, 1);
  assert.equal(t.points, 3);
  assert.deepEqual(t.rule, { rate: 1, dayStart: "06:00", dayEnd: "22:00", perChild: false, kids: null });

  const nuevas = reglas("06:00", "22:00", { pointsPerHour: 10 });
  assert.equal(P.shiftPoints(t, nuevas, 1), 3, "subir los puntos/hora NO reescribe el turno viejo");
  assert.equal(P.computePoints(t, nuevas, 1), 30, "un turno nuevo sí usaría la regla nueva");
  assert.equal(P.isStale(t, nuevas, 1), true, "se puede detectar que quedó desfasado");
  assert.equal(P.isStale(t, s, 1), false);
});

test("un turno sin congelar se calcula en vivo", () => {
  const s = reglas("06:00", "22:00", { pointsPerHour: 2 });
  const t = turno("09:00", "12:00");
  assert.equal(t.points, undefined);
  assert.equal(P.shiftPoints(t, s, 1), 6);
  assert.equal(P.isStale(t, s, 1), false, "sin congelar nunca está desfasado");
});

test("las horas mostradas usan el horario congelado", () => {
  const t = P.freeze(turno("09:00", "12:00"), reglas("06:00", "22:00"), 1);
  assert.equal(P.shiftHours(t, reglas("10:00", "11:00")), 3, "no encoge al estrechar el horario después");
  assert.equal(P.shiftHours(turno("09:00", "12:00"), reglas("10:00", "11:00")), 1, "sin congelar sí usa el actual");
});

test("filtro por periodo", () => {
  const hoy = new Date("2026-07-22T12:00:00"); // miércoles
  assert.equal(P.inPeriod({ date: "2020-01-01" }, "all", hoy), true);
  assert.equal(P.inPeriod({ date: "2026-07-01" }, "month", hoy), true);
  assert.equal(P.inPeriod({ date: "2026-06-30" }, "month", hoy), false);
  assert.equal(P.inPeriod({ date: "2026-07-20" }, "week", hoy), true, "el lunes entra");
  assert.equal(P.inPeriod({ date: "2026-07-26" }, "week", hoy), true, "el domingo entra");
  assert.equal(P.inPeriod({ date: "2026-07-19" }, "week", hoy), false, "el domingo anterior no");
  assert.equal(P.inPeriod({ date: "2026-07-27" }, "week", hoy), false, "el lunes siguiente no");
  assert.equal(P.inPeriod({ date: "no-es-fecha" }, "week", hoy), true, "sin fecha válida no se filtra");
});

test("la semana empieza en lunes también en domingo", () => {
  const domingo = new Date("2026-07-26T12:00:00");
  assert.equal(P.inPeriod({ date: "2026-07-20" }, "week", domingo), true, "el lunes de esa misma semana");
  assert.equal(P.inPeriod({ date: "2026-07-27" }, "week", domingo), false);
});
