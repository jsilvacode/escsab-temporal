import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createBrowserRequest } from "../browser/transport.mjs";
import { applyChange, loadSnapshot, resourceAssetUrls } from "../lib/catalog.mjs";
import { projectEditorialSelection } from "../lib/editorial-selection.mjs";
import { automaticImportAssignments } from "../lib/lesson-import.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const quarterId = "2027-q1";
const lessonId = "leccion-01";
const pngBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/3t8AAAAASUVORK5CYII=";
const png = Buffer.from(pngBase64, "base64");
const introTarget = { year: 2027, quarterId, level: "quarter", element: "introduction" };
const lessonTarget = { year: 2027, quarterId, lessonId, level: "week", element: "lesson" };
const labels = ["Sábado", "Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes"];

function quarterSnapshot() {
  return applyChange(loadSnapshot(root), "quarter.create", {
    year: 2027, quarterNumber: 1, startDate: "2026-12-26", title: "Ensayo de trimestre",
  });
}

async function browser(t, snapshot) {
  globalThis.location = new URL("https://escsab-temporall.vercel.app/admin/");
  globalThis.document = { documentElement: { hasAttribute: name => name === "data-cms-staging" } };
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  let stored;
  let unlocked;
  const bytes = new Map();
  const vault = {
    get unlocked() { return unlocked; },
    exists: async () => Boolean(stored),
    unlock: async (_, initial) => { unlocked = true; stored ??= structuredClone(initial); },
    lock: () => { unlocked = false; },
    transact: async operation => {
      const tentative = structuredClone(stored);
      const { value, write } = await operation(tentative) ?? {};
      if (write) stored = tentative;
      return value;
    },
    putAsset: async (data, sha) => { bytes.set(sha, Uint8Array.from(data)); },
    getAsset: async sha => {
      if (!bytes.has(sha)) throw new Error("Missing fixture");
      return bytes.get(sha);
    },
  };
  const request = await createBrowserRequest({ open: async () => vault,
    readDeployed: async () => ({ snapshot, commit: "a".repeat(40) }) });
  const post = (path, data) => request(path, { method: "POST", data });
  const draft = action => "drafts/cambios" + (action ? "/" + action : "");
  async function login() { await post("login", { username: "rmedina", password: "frase de prueba del CMS" }); }
  await login();
  return {
    request, post, draft, login,
    async current() { return (await request(draft())).draft; },
    async reviewFile(target, name, html, images = []) {
      const form = new FormData();
      form.append("files", new File([html], name, { type: "text/html" }));
      for (const image of images) form.append("readingImages", image);
      form.set("target", JSON.stringify(target));
      const { job } = await post(draft("import"), form);
      const current = await this.current();
      const proposal = automaticImportAssignments(job, target, current.snapshot);
      assert.equal(proposal.ready, true, proposal.reason);
      const input = { version: current.version, assignments: proposal.assignments };
      const { rows } = await post(draft("import/" + job.id + "/review"), input);
      return { job, rows, input, save: (choices = []) => post(draft("import/" + job.id + "/apply"), { ...input, choices, review: true }) };
    },
    async edit(action, data) {
      const current = await this.current();
      return post(draft("change"), { version: current.version, action, data });
    },
  };
}

test("una imagen incrustada y un adjunto relativo aparecen solo en la pieza seleccionada", async t => {
  const base = quarterSnapshot();
  const app = await browser(t, base);
  const html = '<main><article class="card"><h2>Introducción</h2>' +
    '<p><a href="https://biblia.example.org/juan">Juan 3:16</a>.</p>' +
    '<figure><img src="data:image/png;base64,' + pngBase64 + '" alt="Imagen incrustada"><figcaption>Crédito de fotografía</figcaption></figure>' +
    '<p><img src="carpeta/Lámina.png" alt="Material adjunto"></p><p><img src="carpeta/pendiente.png" alt="Pendiente"></p>' +
    '<p><img src="data:image/png;base64,SG9sYQ==" alt="Archivo inválido"></p></article></main>';
  const { job, save } = await app.reviewFile(introTarget, "introduccion.html", html, [
    new File([png], "La\u0301mina.png"),
  ]);
  const fragment = job.items[0].result.fragments[0];
  assert.match(fragment.text, /Crédito de fotografía/);
  assert.match(fragment.text, /!\[Imagen incrustada\]\(cms-imagen:imagen-1\)/);
  assert.match(fragment.text, /!\[Material adjunto\]\(cms-imagen:imagen-2\)/);
  assert.ok(!JSON.stringify(job).includes(pngBase64));
  assert.deepEqual(fragment.readingImages.map(img => Boolean(img.asset)), [true, true, false, false]);
  assert.match(fragment.readingImages[3].issue, /No pudimos leer/);
  const applied = await save();
  const intro = applied.draft.snapshot.quarters[quarterId].introduction;
  assert.ok(intro.studyReferences.some(ref => ref.display === "Juan 3:16"));
  assert.equal(intro.readingImages[0].asset.url, intro.readingImages[1].asset.url);
  const assets = resourceAssetUrls(projectEditorialSelection(base, applied.draft.snapshot, [quarterId + "/intro"]));
  const urls = assets.filter(asset => asset.url.includes("/2027-q1/lectura-"));
  assert.equal(urls.length, 1);
  const preview = await app.request(app.draft("preview-image/" + urls[0].sha256));
  assert.equal(preview.type, "image/png");
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), png);
  const file = new FormData();
  file.set("file", new File([png], "seleccion.png"));
  const uploaded = await app.post(app.draft("assets"), file);
  const attached = await app.edit("reading-image.attach", { quarterId, assetId: uploaded.asset.id, imageId: "imagen-3" });
  assert.equal(attached.draft.snapshot.quarters[quarterId].introduction.readingImages[2].asset.url, urls[0].url);
  await app.edit("quarter.update", { quarterId, description: intro.readingImages.map(image => image.id).join(" ") });
  assert.equal((await app.current()).snapshot.quarters[quarterId].introduction.readingImages, undefined);
});

function lessonHtml(monday, tuesday, wednesday = "Texto del miércoles.") {
  const text = ["Comienza el estudio.", "Texto del domingo.", monday, tuesday, wednesday, "Texto del jueves.", "Texto del viernes."];
  return '<!doctype html><html><head><title>Lección 1 · Esperanza</title></head><body><main>' +
    labels.map((day, index) => '<article class="card"><span>' + day + '</span><h2>Tema ' + day + '</h2><p>' +
      text[index] + ' Lee Mateo 6:19-7:9.</p></article>').join("") + '</main></body></html>';
}

test("la reimportación aplica el cambio de un día, protege el conflicto y recupera solo esa ficha", async t => {
  const base = quarterSnapshot();
  const app = await browser(t, base);
  const reading = (draft, id) => draft.snapshot.quarters[quarterId].lessons[0].days.find(day => day.id === id);
  const initial = await app.reviewFile(lessonTarget, "leccion 1.html", lessonHtml("Lunes inicial.", "Martes inicial."));
  assert.ok(initial.rows.every(row => row.fields.every(field => field.kind === "add")));
  const firstImport = await initial.save();
  assert.equal(firstImport.imported, 7);
  assert.equal(firstImport.draft.snapshot.quarters[quarterId].lessons[0].title, "Esperanza");
  await app.edit("day.update", { quarterId, lessonId, dayId: "martes", contentMarkdown: "Corrección de Raúl." });
  await app.edit("day.update", { quarterId, lessonId, dayId: "jueves", contentMarkdown: "Nota propia del jueves." });
  const repeat = await app.reviewFile(lessonTarget, "leccion 1.html", lessonHtml("Lunes inicial.", "Martes inicial."));
  assert.equal((await repeat.save()).imported, 0);
  const update = await app.reviewFile(lessonTarget, "leccion 1.html", lessonHtml("Lunes corregido por la fuente.", "Martes corregido por la fuente."));
  assert.equal(update.rows.find(row => row.label === "Lunes").fields.find(field => field.name === "body").kind, "replace");
  assert.equal(update.rows.find(row => row.label === "Martes").fields.find(field => field.name === "body").kind, "conflict");
  assert.equal(update.rows.find(row => row.label === "Jueves").fields.find(field => field.name === "body").kind, "keep");
  assert.equal((await update.save()).imported, 1);
  const changed = await app.current();
  assert.match(reading(changed, "lunes").contentMarkdown, /Lunes corregido/);
  assert.equal(reading(changed, "martes").contentMarkdown, "Corrección de Raúl.");
  assert.equal(reading(changed, "jueves").contentMarkdown, "Nota propia del jueves.");
  assert.equal(reading(changed, "lunes").studyReferences[0].display, "Mateo 6:19-7:9");

  const third = await app.reviewFile(lessonTarget, "leccion 1.html", lessonHtml("Lunes corregido por la fuente.", "Martes final en la fuente."));
  await third.save([{ key: quarterId + "/" + lessonId + "/martes", fields: ["body"] }]);
  await app.post("logout", {});
  await app.login();
  const saved = await app.current();
  assert.match(reading(saved, "martes").contentMarkdown, /Martes final en la fuente/);
  await app.post(app.draft("restore-import"), { quarterId, lessonId, dayId: "lunes", version: saved.version });
  const restored = await app.current();
  assert.match(reading(restored, "lunes").contentMarkdown, /Lunes inicial/);
  assert.match(reading(restored, "martes").contentMarkdown, /Martes final en la fuente/);
  assert.equal(reading(restored, "jueves").contentMarkdown, "Nota propia del jueves.");

  await app.edit("day.update", { quarterId, lessonId, dayId: "viernes", contentMarkdown: "" });
  const withFriday = lessonHtml("Lunes inicial.", "Martes final en la fuente.")
    .replace("Texto del viernes.", "Texto nuevo del viernes.");
  const changedFriday = await app.reviewFile(lessonTarget, "leccion 1.html", withFriday);
  const change = changedFriday.rows.find(row => row.label === "Viernes").fields.find(field => field.name === "body");
  assert.equal(change.kind, "conflict", "Quitar el texto también cuenta como corrección manual");
  assert.equal(change.before, "");
  await changedFriday.save();
  assert.equal(reading(await app.current(), "viernes").contentMarkdown, "");
});
