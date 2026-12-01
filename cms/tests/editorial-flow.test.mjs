import { compareImport } from "../browser/import-review.mjs";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { applyChange, applyDueActivation, chileDate, loadSnapshot, localResourceUrls, resourceAssetUrls } from "../lib/catalog.mjs";
import { lessonIndexLinks } from "../lib/ingest-text.mjs";
import { assignImportedFragment, automaticImportAssignments, importDestination } from "../lib/lesson-import.mjs";
import { editorialResourcePath } from "../lib/publication-model.mjs";
import { snapshotFiles } from "../lib/catalog-model.mjs";
import { githubClient } from "../browser/github.mjs";
import { createSandbox } from "../sandbox.mjs";
import { scanIndexes } from "../sync-indexes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

function quarterWithLessons(startDate = "2027-01-02") {
  let snapshot = applyChange(loadSnapshot(root), "year.create", { year: 2027 });
  snapshot = applyChange(snapshot, "quarter.create", {
    year: 2027, quarterNumber: 1, startDate, title: "Grandes profecías",
  });
  return snapshot;
}

test("la fecha chilena activa el trimestre programado independiente de la visibilidad", () => {
  const initial = loadSnapshot(root);
  const target = "2026-q3";
  const visible = applyChange(initial, "quarter.status", { quarterId: target, status: "published" });
  const scheduled = applyChange(visible, "quarter.schedule", { quarterId: target, date: "2030-01-01" });
  const before = new Date("2030-01-01T02:59:00Z");
  const after = new Date("2030-01-01T03:01:00Z");
  assert.equal(chileDate(before), "2029-12-31");
  assert.equal(chileDate(after), "2030-01-01");
  assert.equal(scheduled.registry.activeCatalog, initial.registry.activeCatalog);
  assert.equal(applyDueActivation(scheduled, before), null);
  assert.throws(() => applyChange(scheduled, "quarter.status", { quarterId: target, status: "archived" }), /Cancela la activación/);
  const activated = applyDueActivation(scheduled, after);
  assert.match(activated.registry.activeCatalog, /2026-q3/);
  assert.equal(activated.registry.scheduledActivation, undefined);
  assert.equal(applyDueActivation(activated, after), null);
  assert.deepEqual(applyChange(scheduled, "quarter.activate", { quarterId: target }), activated);
});

test("un índice de lecciones conserva enlaces verificables y evita asignar destinos ambiguos", () => {
  const index = new URL("https://material.example.com/indice.html");
  const links = lessonIndexLinks(Buffer.from([
    '<nav><a href="ayuda.html">Ayuda</a></nav>',
    '<a href="leccion-01-lunes.html">Lección 1 lunes</a>',
    '<a href="leccion-01-lunes.html#inicio">Mismo documento</a>',
    '<a href="https://otra-fuente.example.com/externo.pdf">Otra fuente</a>',
    '<a href="leccion-02.html">Lección 2</a>',
  ].join("")), index);
  assert.equal(links.length, 2);
  const data = loadSnapshot(root);
  const target = { quarterId: "2026-q4", level: "quarter" };
  const day = importDestination(data, target, links[0].hint);
  assert.equal(day.lessonId, data.quarters["2026-q4"].lessons[0].id);
  assert.equal(day.dayId, "lunes");
  assert.equal(importDestination(data, target, links[1].hint), null);
  assert.equal(importDestination(data, { ...target, level: "week", lessonId: day.lessonId }, { suggestedDayId: "martes" }).dayId, "martes");
  assert.equal(importDestination(data, { ...target, level: "day", lessonId: day.lessonId, dayId: "viernes" }, {}).dayId, "viernes");
});

test("la introducción y las lecturas HTML se aplican a sus destinos editoriales con referencias y procedencia", () => {
  let snapshot = applyChange(loadSnapshot(root), "year.create", { year: 2027 });
  snapshot = applyChange(snapshot, "quarter.create", {
    year: 2027, quarterNumber: 1, startDate: "2027-01-02", title: "Grandes profecías",
  });
  const quarterId = "2027-q1";
  const intro = {
    suggestedContentType: "quarter-introduction", title: "El aniversario del Mesías",
    location: "Documento · Introducción del trimestre", text: "Una promesa en Daniel 9:24-27.",
  };
  snapshot = assignImportedFragment(snapshot, {
    target: { level: "quarter", quarterId },
    items: [{ result: { name: "intro.html", kind: "html", sha256: "a".repeat(64), fragments: [intro] } }],
  }, { contentType: "quarter-introduction", item: 0, fragment: 0, quarterId });
  const quarter = snapshot.quarters[quarterId];
  assert.equal(quarter.description, intro.text);
  assert.equal(quarter.introduction.subtitle, intro.title);
  assert.equal(quarter.introduction.studyReferences[0].display, "Daniel 9:24-27");
  assert.equal(quarter.introduction.contentSource.file, "intro.html");
  assert.equal(quarter.introduction.contentSource.reviewStatus, "reviewed");

  const lesson = quarter.lessons[0];
  const day = lesson.days[0];
  const reading = { title: "Sábado: El principio", suggestedLessonTitle: "El principio",
    suggestedLessonNumber: 1, suggestedDayId: "sabado", text: "Lee Juan 3:16." };
  snapshot = assignImportedFragment(snapshot, {
    target: { level: "week", quarterId, lessonId: lesson.id },
    items: [{ result: { name: "leccion 1.html", kind: "html", sha256: "b".repeat(64), fragments: [reading] } }],
  }, { item: 0, fragment: 0, quarterId, lessonId: lesson.id, dayId: day.id });
  assert.equal(snapshot.quarters[quarterId].lessons[0].title, "El principio");
  assert.equal(snapshot.quarters[quarterId].lessons[0].days[0].title, reading.title);
  assert.equal(snapshot.quarters[quarterId].lessons[0].days[0].studyReferences[0].display, "Juan 3:16");
});

test("las imágenes de introducción y lección se publican en las ubicaciones que usa el sitio", () => {
  let snapshot = loadSnapshot(root);
  const quarterId = "2026-q4";
  const introChecksum = "sha256:" + "a".repeat(64);
  const lessonChecksum = "sha256:" + "b".repeat(64);
  snapshot = applyChange(snapshot, "quarter.update", {
    quarterId,
    introduction: { imageAsset: { name: "introduccion.jpg", kind: "image", sha256: introChecksum, sizeBytes: 2048 } },
  });
  snapshot = applyChange(snapshot, "lesson.update", {
    quarterId, lessonId: "leccion-01",
    imageAsset: { name: "portada.png", kind: "image", sha256: lessonChecksum, sizeBytes: 4096 },
  });

  const quarter = snapshot.quarters[quarterId];
  const introImage = quarter.introduction.imageAsset;
  const lessonImage = quarter.lessons[0].imageAsset;
  assert.equal(introImage.url, `/images/editorial/${quarterId}/introduccion-${"a".repeat(12)}.jpg`);
  assert.equal(quarter.introduction.image, introImage.url);
  assert.equal(lessonImage.url, `/images/editorial/${quarterId}/leccion-01-${"b".repeat(12)}.png`);
  assert.equal(quarter.lessons[0].image, lessonImage.url);
  assert.ok(resourceAssetUrls(snapshot).some(asset => asset.url === introImage.url && asset.sha256 === introChecksum));
  assert.ok(resourceAssetUrls(snapshot).some(asset => asset.url === lessonImage.url && asset.sha256 === lessonChecksum));
  assert.ok(localResourceUrls(snapshot).includes(introImage.url));
  assert.ok(localResourceUrls(snapshot).includes(lessonImage.url));
  assert.equal(editorialResourcePath(introImage.url), `public${introImage.url}`);
  assert.equal(editorialResourcePath(lessonImage.url), `public${lessonImage.url}`);
  assert.throws(() => editorialResourcePath("/images/editorial/2026-q4/../secret.png"), /ruta editorial/i);
  assert.throws(() => applyChange(snapshot, "lesson.update", {
    quarterId, lessonId: "leccion-01",
    imageAsset: { name: "portada.pdf", kind: "pdf", sha256: lessonChecksum, sizeBytes: 4096 },
  }), /imagen PNG, JPG, GIF o WebP/i);
});

test("la publicación temporal incluye un trimestre parcial en preparación sin cambiar la vigencia", async () => {
  const base = loadSnapshot(root);
  let snapshot = applyChange(base, "year.create", { year: 2027 });
  snapshot = applyChange(snapshot, "quarter.create", {
    year: 2027, quarterNumber: 1, startDate: "2027-01-02", title: "Prueba parcial",
  });
  snapshot.quarters["2027-q1"].description = "Introducción de prueba";
  const files = snapshotFiles(base);
  const requests = [];
  let blob = 0;
  const fetcher = async (url, init = {}) => {
    const parsed = new URL(url);
    const route = parsed.pathname.replace("/repos/jsilvacode/escsab-temporal", "");
    requests.push({ route, method: init.method ?? "GET", body: init.body ? JSON.parse(init.body) : undefined });
    let payload;
    if (route === "/git/ref/heads/main") payload = { object: { sha: "a".repeat(40) } };
    else if (route === "/git/commits/" + "a".repeat(40)) payload = { tree: { sha: "b".repeat(40) } };
    else if (route.startsWith("/contents/")) {
      const path = decodeURIComponent(route.slice("/contents/".length));
      const content = files.get(path);
      assert.ok(content, "se leyó un archivo editorial conocido: " + path);
      payload = { type: "file", encoding: "base64", content: Buffer.from(content).toString("base64") };
    } else if (route === "/git/blobs") payload = { sha: ("d" + String(++blob).padStart(39, "0")).slice(0, 40) };
    else if (route === "/git/trees") payload = { sha: "e".repeat(40) };
    else if (route === "/git/commits") payload = { sha: "f".repeat(40) };
    else assert.fail("Ruta GitHub inesperada: " + route);
    return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
  };

  const result = await githubClient("test-token", fetcher).prepare({
    base, snapshot, includeDrafts: true, readAsset: async () => Buffer.alloc(0),
  });

  assert.equal(result.snapshot.registry.activeCatalog, base.registry.activeCatalog);
  assert.equal(result.snapshot.registry.quarters.find(entry => entry.id === "2027-q1").status, "draft");
  assert.ok(requests.some(item => item.route === "/git/blobs"
    && Buffer.from(item.body.content, "base64").toString().includes("2027-q1")));
});

test("la importación completa detecta e incorpora la introducción del trimestre sin selección manual", () => {
  let snapshot = quarterWithLessons();
  const job = {
    status: "ready",
    items: [{ status: "ready", result: { fragments: [{
      suggestedContentType: "quarter-introduction", title: "Esperanza para todos",
      text: "La promesa de Daniel 9:24-27 recorre toda la historia.",
    }] } }],
  };
  const assignment = automaticImportAssignments(job, { element: "introduction", quarterId: "2027-q1" }, snapshot);
  assert.equal(assignment.ready, true);
  assert.equal(assignment.assignments.length, 1);
  assert.equal(assignment.assignments[0].contentType, "quarter-introduction");
  snapshot = assignImportedFragment(snapshot, job, assignment.assignments[0]);
  assert.equal(snapshot.quarters["2027-q1"].description, job.items[0].result.fragments[0].text);
  assert.equal(snapshot.quarters["2027-q1"].introduction.subtitle, "Esperanza para todos");
  assert.equal(snapshot.quarters["2027-q1"].introduction.studyReferences[0].display, "Daniel 9:24-27");
  const emptyIntroduction = { ...job, items: [{ status: "ready", result: { fragments: [{
    suggestedContentType: "quarter-introduction", title: "Sin lectura", text: "   ",
  }] } }] };
  assert.equal(automaticImportAssignments(emptyIntroduction, { element: "introduction", quarterId: "2027-q1" }, snapshot).ready, false);
});

test("la importación de una lección entrega los siete días en orden y rechaza estructuras incompletas o ambiguas", () => {
  const snapshot = quarterWithLessons();
  const lesson = snapshot.quarters["2027-q1"].lessons[0];
  const fragments = lesson.days.map((day, index) => ({
    destination: { quarterId: "2027-q1", lessonId: lesson.id, dayId: day.id, date: day.date },
    title: day.dayName + ": promesa " + index,
    text: "Lee Juan 3:" + (16 + index) + ".",
    ...(index === 0 ? { suggestedLessonTitle: "La promesa" } : {}),
  }));
  const job = { status: "ready", items: [{ status: "ready", result: { fragments } }] };
  const target = { element: "lesson", quarterId: "2027-q1", lessonId: lesson.id };
  const automatic = automaticImportAssignments(job, target, snapshot);
  assert.equal(automatic.ready, true);
  assert.deepEqual(automatic.assignments.map(item => item.dayId), lesson.days.map(day => day.id));
  let updated = snapshot;
  for (const assignment of automatic.assignments) updated = assignImportedFragment(updated, job, assignment);
  const saved = updated.quarters["2027-q1"].lessons[0];
  assert.equal(saved.title, "La promesa");
  assert.equal(saved.days.length, 7);
  assert.equal(saved.days[6].studyReferences[0].display, "Juan 3:22");

  const incomplete = { status: "ready", items: [{ status: "ready", result: { fragments: fragments.slice(0, 6) } }] };
  assert.equal(automaticImportAssignments(incomplete, target, snapshot).ready, false);
  const ambiguous = { status: "ready", items: [{ status: "ready", result: { fragments: [...fragments, fragments[0]] } }] };
  assert.match(automaticImportAssignments(ambiguous, target, snapshot).reason, /más de una sección/);
  const warned = { status: "ready", items: [{ status: "ready", result: { warnings: ["Revisa el original."], fragments } }] };
  assert.equal(automaticImportAssignments(warned, target, snapshot).ready, false);
});

test("una fuente manual solo se consulta al pedir la revisión", async () => {
  const original = loadSnapshot(root);
  const url = "https://material.example.com/indice";
  const data = applyChange(original, "resource.index", { quarterId: "2026-q4", type: "audio", url, mode: "manual" });
  const queried = [];
  const options = { report: () => {}, download: async value => {
    queried.push(value);
    return { missing: true };
  } };
  assert.equal((await scanIndexes(data, options)).snapshot, data);
  assert.deepEqual(queried, []);
  assert.equal((await scanIndexes(data, { ...options, manual: true })).snapshot, data);
  assert.deepEqual(queried, [url]);
});

test("la copia vuelve a consultar un índice automático al cumplirse una semana", async (t) => {
  const original = loadSnapshot(root);
  const quarterId = original.registry.quarters.find(entry => entry.catalog === original.registry.activeCatalog).id;
  const url = "https://material.example.com/indice";
  const dataDir = await mkdtemp(join(tmpdir(), "escuela-revision-semanal-"));
  let now = Date.parse("2030-01-01T12:00:00Z");
  let checks = 0;
  const sandbox = await createSandbox({ root, dataDir, now: () => new Date(now), autoTick: false,
    build: ({ workspace }) => mkdir(join(workspace, "dist"), { recursive: true }),
    download: async source => {
      if (source === url) checks++;
      return { missing: true };
    },
  });
  t.after(async () => { await sandbox.close(); await rm(dataDir, { recursive: true, force: true }); });
  const origin = await sandbox.listen(0);
  const endpoint = origin + "/admin/sandbox/";
  const { history: [{ id }] } = await (await fetch(endpoint + "history")).json();
  const snapshot = applyChange(original, "resource.index", { quarterId, type: "audio", url, mode: "automatic" });
  const data = new FormData();
  data.set("base", id);
  data.set("snapshot", JSON.stringify(snapshot));
  const response = await fetch(endpoint + "publish", {
    method: "POST", headers: { origin, "x-cms-sandbox": "1" }, body: data,
  });
  const release = await response.json();
  assert.equal(response.status, 202, JSON.stringify(release));
  let status = release;
  for (let attempt = 0; status.state === "validating" && attempt < 40; attempt++) {
    await delay(20);
    status = await (await fetch(endpoint + "status?id=" + release.candidate)).json();
  }
  assert.equal(status.state, "published");
  await sandbox.tick();
  assert.equal(checks, 1);
  now += 7 * 86_400_000 - 1;
  await sandbox.tick();
  assert.equal(checks, 1);
  now += 1;
  await sandbox.tick();
  assert.equal(checks, 2);
});

test("el 26 de diciembre pertenece al trimestre editorial siguiente y un cambio de fecha requiere revisión", async () => {
  const snapshot = quarterWithLessons();
  const quarter = snapshot.quarters["2027-q1"];
  const lesson = quarter.lessons[0];
  const day = lesson.days[0];
  const target = { element: "lesson", quarterId: quarter.id, lessonId: lesson.id };
  const fragment = { title: "Sábado", text: "Lectura de prueba.", sourceDateLabel: "Sábado 26 de diciembre",
    suggestedMonthDay: "12-26", destination: { quarterId: quarter.id, lessonId: lesson.id, dayId: day.id, date: day.date } };
  const job = { status: "ready", items: [{ status: "ready", result: {
    name: "lectura.html", kind: "html", sha256: "a".repeat(64), fragments: [fragment],
  } }] };
  const review = automaticImportAssignments(job, target, snapshot);
  assert.equal(review.review[0].status, "Revisar");
  assert.equal(review.review[0].printed, "Sábado 26 de diciembre");
  assert.equal(review.review[0].expected, "2027-01-02");
  const corrected = quarterWithLessons("2026-12-26");
  fragment.destination.date = corrected.quarters[quarter.id].lessons[0].days[0].date;
  const [assignment] = automaticImportAssignments(job, target, corrected).assignments;
  assert.equal(assignment.dayId, "sabado");
  const saved = assignImportedFragment(corrected, job, assignment);
  saved.quarters[quarter.id].lessons[0].days[0].contentMarkdown = "Corrección manual.";
  const [row] = await compareImport(saved, job, [assignment]);
  assert.equal(row.fields.find(field => field.name === "body").kind, "keep");
  assert.equal(saved.quarters[quarter.id].lessons[0].days[0].contentSource.printedDate, "Sábado 26 de diciembre");
});
