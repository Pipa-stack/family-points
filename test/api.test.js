/* Pruebas de la API contra un servidor real en modo memoria (sin DATABASE_URL).
   Se ejecutan con `npm test` (node:test, sin dependencias extra). */
"use strict";

const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const path = require("node:path");

const PORT = 3987;
const BASE = `http://127.0.0.1:${PORT}`;
let server;

const api = async (method, url, body, headers) => {
  const res = await fetch(BASE + url, {
    method,
    headers: Object.assign(body === undefined ? {} : { "Content-Type": "application/json" }, headers || {}),
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body)),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, type: res.headers.get("content-type") || "", etag: res.headers.get("etag") };
};

const newFamily = async () => {
  const r = await api("POST", "/api/family");
  assert.equal(r.status, 201);
  return r.json;
};

before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: "", NODE_ENV: "test", RAILWAY_ENVIRONMENT: "" },
    stdio: "ignore",
  });
  // Espera a que responda /api/health (unos 5 s como mucho).
  for (let i = 0; i < 100; i++) {
    try { if ((await api("GET", "/api/health")).status === 200) return; } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("el servidor no arrancó");
});

after(() => { if (server) server.kill(); });

test("health informa del almacenamiento", async () => {
  const r = await api("GET", "/api/health");
  assert.deepEqual(r.json, { ok: true, storage: "memory" });
});

test("crear familia devuelve código y estado por defecto", async () => {
  const f = await newFamily();
  assert.match(f.code, /^FAM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
  assert.equal(f.data.members.length, 2);
  assert.equal(f.data.shifts.length, 0);
  assert.equal(f.data.settings.pointsPerHour, 1);
  assert.ok(f.updatedAt);
});

test("los códigos son distintos entre familias", async () => {
  const [a, b] = [await newFamily(), await newFamily()];
  assert.notEqual(a.code, b.code);
});

test("leer una familia acepta el código en minúsculas", async () => {
  const f = await newFamily();
  const r = await api("GET", "/api/family/" + f.code.toLowerCase());
  assert.equal(r.status, 200);
  assert.equal(r.json.code, f.code);
});

test("familia inexistente responde 404 en JSON", async () => {
  const r = await api("GET", "/api/family/FAM-NOEXISTE");
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: "not_found" });
});

test("una ruta desconocida de /api responde JSON, no el HTML de la SPA", async () => {
  const r = await api("GET", "/api/loquesea");
  assert.equal(r.status, 404);
  assert.match(r.type, /application\/json/);
  assert.deepEqual(r.json, { error: "not_found" });
});

test("una ruta desconocida de la web devuelve la SPA", async () => {
  const r = await api("GET", "/f/FAM-ABCD2345");
  assert.equal(r.status, 200);
  assert.match(r.type, /text\/html/);
});

test("guardar config sanea los valores del cliente", async () => {
  const f = await newFamily();
  const r = await api("PUT", `/api/family/${f.code}/config`, {
    settings: { pointsPerHour: -5, dayStart: "25:99", dayEnd: "23:30", perChild: "sí" },
    members: [{ name: "x".repeat(80), avatar: 999 }],
    children: [{ name: "" }],
  });
  assert.equal(r.status, 200);
  const { json } = await api("GET", "/api/family/" + f.code);
  assert.equal(json.data.settings.pointsPerHour, 1, "un valor negativo cae al defecto");
  assert.equal(json.data.settings.dayStart, "06:00", "una hora inválida cae al defecto");
  assert.equal(json.data.settings.dayEnd, "23:30");
  assert.equal(json.data.settings.perChild, true);
  assert.equal(json.data.members[0].name.length, 24, "el nombre se recorta a 24");
  assert.equal(json.data.members[0].avatar, 0, "un avatar fuera de rango cae al defecto");
  assert.ok(json.data.members[0].id, "se asigna id si no viene");
  assert.equal(json.data.children[0].name, "Peque");
});

test("guardar config no toca los turnos", async () => {
  const f = await newFamily();
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "s1", date: "2026-07-20", start: "09:00", end: "12:00" } });
  await api("PUT", `/api/family/${f.code}/config`, { settings: { pointsPerHour: 3 } });
  const { json } = await api("GET", "/api/family/" + f.code);
  assert.equal(json.data.shifts.length, 1);
  assert.equal(json.data.settings.pointsPerHour, 3);
});

test("un turno se crea y se actualiza por id, sin duplicarse", async () => {
  const f = await newFamily();
  const base = { id: "turno-1", date: "2026-07-20", memberId: "m1", start: "09:00", end: "12:00", note: "mañana" };
  await api("POST", `/api/family/${f.code}/shifts`, { shift: base });
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { ...base, end: "13:00" } });
  const { json } = await api("GET", "/api/family/" + f.code);
  assert.equal(json.data.shifts.length, 1);
  assert.equal(json.data.shifts[0].end, "13:00");
});

test("un turno con datos inválidos se sanea en vez de rechazarse", async () => {
  const f = await newFamily();
  await api("POST", `/api/family/${f.code}/shifts`, {
    shift: { id: "s2", date: "no-es-fecha", start: "99:99", end: "12:00", kids: -3, note: "n".repeat(300) },
  });
  const { json } = await api("GET", "/api/family/" + f.code);
  const sh = json.data.shifts[0];
  assert.match(sh.date, /^\d{4}-\d{2}-\d{2}$/, "fecha inválida → hoy");
  assert.equal(sh.start, "", "hora inválida → vacía");
  assert.equal(sh.end, "12:00");
  assert.equal(sh.kids, 0, "kids negativo → 0");
  assert.equal(sh.note.length, 120, "la nota se recorta a 120");
});

test("borrar un turno lo quita y deja los demás", async () => {
  const f = await newFamily();
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "a", date: "2026-07-20" } });
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "b", date: "2026-07-21" } });
  const del = await api("DELETE", `/api/family/${f.code}/shifts/a`);
  assert.equal(del.status, 200);
  const { json } = await api("GET", "/api/family/" + f.code);
  assert.deepEqual(json.data.shifts.map((s) => s.id), ["b"]);
});

test("dos dispositivos que guardan a la vez no se pisan", async () => {
  const f = await newFamily();
  const ids = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"];
  await Promise.all(ids.map((id) =>
    api("POST", `/api/family/${f.code}/shifts`, { shift: { id, date: "2026-07-20", start: "10:00", end: "11:00" } })));
  const { json } = await api("GET", "/api/family/" + f.code);
  assert.deepEqual(json.data.shifts.map((s) => s.id).sort(), ids, "no se pierde ningún turno concurrente");
});

test("el reemplazo completo sobrescribe todo el estado", async () => {
  const f = await newFamily();
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "viejo", date: "2026-07-20" } });
  const r = await api("PUT", `/api/family/${f.code}`, {
    data: { settings: { pointsPerHour: 2 }, members: [{ id: "m9", name: "Ana" }], children: [], shifts: [] },
  });
  assert.equal(r.status, 200);
  const { json } = await api("GET", "/api/family/" + f.code);
  assert.equal(json.data.shifts.length, 0);
  assert.deepEqual(json.data.members.map((m) => m.name), ["Ana"]);
});

test("operar sobre una familia inexistente da 404", async () => {
  const code = "FAM-NOEXISTE";
  assert.equal((await api("PUT", `/api/family/${code}/config`, { settings: {} })).status, 404);
  assert.equal((await api("POST", `/api/family/${code}/shifts`, { shift: { id: "x" } })).status, 404);
  assert.equal((await api("DELETE", `/api/family/${code}/shifts/x`)).status, 404);
  assert.equal((await api("PUT", `/api/family/${code}`, { data: {} })).status, 404);
});

test("un cuerpo mal formado o vacío no tumba el servidor", async () => {
  const f = await newFamily();
  const malo = await api("POST", `/api/family/${f.code}/shifts`, "{esto no es json");
  assert.equal(malo.status, 400);
  assert.deepEqual(malo.json, { error: "bad_json" });
  const sinTurno = await api("POST", `/api/family/${f.code}/shifts`, {});
  assert.equal(sinTurno.status, 400);
  assert.deepEqual(sinTurno.json, { error: "bad_shift" });
  assert.equal((await api("PUT", `/api/family/${f.code}`, { data: null })).status, 400);
  assert.equal((await api("GET", "/api/health")).status, 200, "el servidor sigue vivo");
});

test("el poll con ETag responde 304 mientras no cambie nada", async () => {
  const f = await newFamily();
  const primera = await api("GET", "/api/family/" + f.code);
  assert.ok(primera.etag, "la lectura trae ETag");

  const repetida = await api("GET", "/api/family/" + f.code, undefined, { "If-None-Match": primera.etag });
  assert.equal(repetida.status, 304, "sin cambios → 304");
  assert.equal(repetida.text, "", "y sin cuerpo");

  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "e1", date: "2026-07-20" } });
  const tras = await api("GET", "/api/family/" + f.code, undefined, { "If-None-Match": primera.etag });
  assert.equal(tras.status, 200, "tras un cambio vuelve el estado completo");
  assert.notEqual(tras.etag, primera.etag, "y el ETag cambia");
});

test("los puntos congelados se guardan y se sanean", async () => {
  const f = await newFamily();
  await api("POST", `/api/family/${f.code}/shifts`, {
    shift: { id: "p1", date: "2026-07-20", start: "09:00", end: "12:00", points: 3, rule: { rate: 1, dayStart: "06:00", dayEnd: "22:00", perChild: false, kids: null } },
  });
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "p2", date: "2026-07-20", points: -7, rule: { rate: -1, dayStart: "nope", dayEnd: "23:00", perChild: 1, kids: "3" } } });
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "p3", date: "2026-07-20" } });

  const { json } = await api("GET", "/api/family/" + f.code);
  const byId = Object.fromEntries(json.data.shifts.map((s) => [s.id, s]));
  assert.equal(byId.p1.points, 3);
  assert.deepEqual(byId.p1.rule, { rate: 1, dayStart: "06:00", dayEnd: "22:00", perChild: false, kids: null });
  assert.equal(byId.p2.points, null, "puntos negativos → null");
  assert.deepEqual(byId.p2.rule, { rate: 1, dayStart: "06:00", dayEnd: "23:00", perChild: true, kids: 3 }, "la regla se sanea campo a campo");
  assert.equal(byId.p3.points, null, "sin puntos → null (turno antiguo, se calcula en vivo)");
  assert.equal(byId.p3.rule, null);
});

test("rotar el código conserva los datos e invalida el anterior", async () => {
  const f = await newFamily();
  await api("POST", `/api/family/${f.code}/shifts`, { shift: { id: "r1", date: "2026-07-20", start: "09:00", end: "12:00", points: 3 } });

  const r = await api("POST", `/api/family/${f.code}/rotate`, {});
  assert.equal(r.status, 200);
  assert.match(r.json.code, /^FAM-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
  assert.notEqual(r.json.code, f.code);
  assert.equal(r.json.previous, f.code);

  const viejo = await api("GET", "/api/family/" + f.code);
  assert.equal(viejo.status, 404, "el código anterior deja de funcionar");

  const nuevo = await api("GET", "/api/family/" + r.json.code);
  assert.equal(nuevo.status, 200);
  assert.deepEqual(nuevo.json.data.shifts.map((s) => s.id), ["r1"], "los turnos siguen ahí");
  assert.equal(nuevo.json.data.shifts[0].points, 3);
});

test("rotar una familia inexistente da 404", async () => {
  const r = await api("POST", "/api/family/FAM-NOEXISTE/rotate", {});
  assert.equal(r.status, 404);
  assert.deepEqual(r.json, { error: "not_found" });
});

test("los ficheros de la PWA se sirven", async () => {
  const m = await api("GET", "/manifest.webmanifest");
  assert.equal(m.status, 200);
  assert.equal(m.json.start_url, "/");
  assert.equal((await api("GET", "/sw.js")).status, 200);
  assert.equal((await api("GET", "/points.js")).status, 200);
  assert.equal((await api("GET", "/icon.svg")).status, 200);
});

test("los errores no filtran trazas de pila ni rutas", async () => {
  const r = await api("GET", "/api/family/FAM-NOEXISTE");
  assert.doesNotMatch(r.text, /at .*server\.js|node_modules|C:\\|\/home\//);
});
