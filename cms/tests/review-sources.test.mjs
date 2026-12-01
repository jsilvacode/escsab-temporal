import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createBrowserRequest } from "../browser/transport.mjs";
import { applyChange, loadSnapshot } from "../lib/catalog.mjs";
import { automaticImportAssignments } from "../lib/lesson-import.mjs";
import { mergeEditorialSnapshot } from "../lib/publication-model.mjs";
import { discoverReviewSource } from "../lib/review-source-discovery.mjs";
import { scanIndexes } from "../sync-indexes.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const quarterId = "2026-q4";
const lessonId = "leccion-03";
const host = "materiales.example.org";
const index = "https://" + host + "/trimestre/index.html";
const monday = "https://" + host + "/trimestre/leccion-03-lunes.html";
const friday = "https://" + host + "/trimestre/leccion-03-viernes.html";
const unknown = "https://" + host + "/trimestre/lectura.pdf";
const schedule = { quarterId, id: "fuente-ensayo", name: "Archivo trimestral", type: "lesson",
  url: index, scope: { lessonId }, mode: "automatic", enabled: true };

async function browserRequest(t, initial, download) {
  globalThis.location = new URL("https://escsab-temporall.vercel.app/admin/");
  globalThis.document = { documentElement: { hasAttribute: name => name === "data-cms-staging" } };
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  let state;
  let unlocked = false;
  const files = new Map();
  const vault = {
    get unlocked() { return unlocked; },
    exists: async () => Boolean(state),
    unlock: async (_, data) => { unlocked = true; state ??= structuredClone(data); },
    getAsset: async checksum => files.get(checksum),
    putAsset: async (bytes, checksum) => { files.set(checksum, bytes); },
    async transact(change) {
      const copy = structuredClone(state);
      const outcome = await change(copy);
      if (outcome.write) state = copy;
      return outcome.value;
    },
  };
  const request = await createBrowserRequest({ open: async () => vault, readSource: download,
    readDeployed: async () => ({ snapshot: initial, commit: "a".repeat(40) }) });
  await request("login", { method: "POST", data: { username: "rmedina", password: "Solo para ensayos de fuentes" } });
  return request;
}

function fixture() {
  const availability = new Map();
  const requests = [];
  availability.set(index, '<main><a href="leccion-03-lunes.html">Lección 3 lunes</a>' +
    '<a href="leccion-03-viernes.html">Lección 3 viernes</a>' +
    '<a href="leccion-04-sabado.html">Lección 4 sábado</a>' +
    '<a href="https://no-autorizado.example.org/lectura.pdf">Otro dominio</a></main>');
  availability.set(monday, "<main><h1>Lección 3 lunes</h1><p>Original privado de ensayo</p></main>");
  const download = async (url, { allowedHosts, maxBytes }) => {
    requests.push(url);
    const address = new URL(url);
    assert.ok(allowedHosts.includes(address.hostname));
    if (!availability.has(url)) return { missing: true, url: address };
    const bytes = Buffer.from(availability.get(url));
    assert.ok(bytes.length <= maxBytes);
    return { bytes, url: address, contentType: "text/html" };
  };
  return { availability, download, requests };
}

test("dos ciclos detectan hallazgos nuevos o cambiados y conservan las lecciones publicadas", async () => {
  const original = loadSnapshot(root);
  const { availability, download, requests } = fixture();
  let snapshot = applyChange(original, "resource.review-source", schedule);
  snapshot = applyChange(snapshot, "resource.review-source", { ...schedule, id: "lecturas-manuales", name: "Para cotejo",
    type: "reading", url: unknown, mode: "manual" });
  let time = new Date("2026-12-01T03:17:00Z");
  const options = { download, report: () => {}, now: () => time };
  const first = await scanIndexes(snapshot, options);
  const data = first.snapshot.quarters[quarterId].resourceAutomation;
  const initial = data.reviewSourceResults[schedule.id];
  assert.deepEqual(initial.candidates.map(item => item.dayId), ["lunes"]);
  assert.ok(initial.candidates[0].checksum);
  assert.equal(initial.lastCheckedAt, time.toISOString());
  assert.equal(first.files.size, 0);
  assert.equal(requests.includes(unknown), false);
  assert.ok(!JSON.stringify(data).includes("Original privado"));
  assert.deepEqual(first.snapshot.quarters[quarterId].lessons, original.quarters[quarterId].lessons);

  availability.set(friday, "<main><p>Nueva lectura con cita Mateo 6:19-7:9.</p></main>");
  availability.set(monday, "<main><h1>Lección 3 lunes</h1><p>Original privado corregido</p></main>");
  time = new Date("2026-12-08T03:17:00Z");
  const second = await scanIndexes(first.snapshot, options);
  const result = second.snapshot.quarters[quarterId].resourceAutomation.reviewSourceResults[schedule.id];
  assert.deepEqual(result.candidates.map(item => item.dayId), ["lunes", "viernes"]);
  assert.notEqual(result.candidates[0].checksum, initial.candidates[0].checksum);
  assert.equal(result.lastCheckedAt, time.toISOString());
  assert.equal((await scanIndexes(second.snapshot, options)).snapshot, second.snapshot);
  availability.delete(index);
  assert.equal((await scanIndexes(second.snapshot, options)).snapshot, second.snapshot);
  const paused = applyChange(second.snapshot, "resource.review-source", { ...schedule, enabled: false });
  requests.length = 0;
  assert.equal((await scanIndexes(paused, options)).snapshot, paused);
  assert.deepEqual(requests, []);
});

test("un repositorio público reconoce los documentos de la carpeta y la revisión de cada blob", async () => {
  const quarter = loadSnapshot(root).quarters[quarterId];
  const url = "https://github.com/ejemplo/materiales/tree/main/trimestre";
  const requested = [];
  const result = await discoverReviewSource({ ...schedule, url }, {
    quarter, allowedHosts: ["github.com", "api.github.com", "raw.githubusercontent.com"],
    download: async address => {
      requested.push(address);
      return { url: new URL(address), bytes: Buffer.from(JSON.stringify({ truncated: false, tree: [
        { type: "blob", path: "trimestre/leccion-03-viernes.md", sha: "b".repeat(40) },
        { type: "blob", path: "trimestre/leccion-04-sabado.html", sha: "a".repeat(40) },
        { type: "blob", path: "otro/leccion-03-lunes.md", sha: "a".repeat(40) },
      ] })) };
    },
  });
  assert.equal(requested.length, 1);
  assert.match(requested[0], /\/git\/trees\/main\?recursive=1$/);
  assert.equal(result.state, "ready");
  assert.equal(result.candidates.length, 1);
  assert.equal(result.candidates[0].dayId, "viernes");
  assert.equal(result.candidates[0].checksum, "git:" + "b".repeat(40));
});

test("la comprobación manual es privada y una fuente que cambia vuelve a quedar por revisar", async t => {
  const { download, availability } = fixture();
  const initial = applyChange(loadSnapshot(root), "resource.review-source", { ...schedule, mode: "manual" });
  const request = await browserRequest(t, initial, download);
  const path = "drafts/cambios/review-source/" + quarterId + "/" + schedule.id;
  const scan = () => request(path, { method: "POST", data: {} });
  const first = await scan();
  assert.equal(first.candidates.length, 1);
  assert.equal(first.candidates[0].reviewed, false);
  await request(path, { method: "POST", data: { mark: true, url: first.candidates[0].url, checksum: first.candidates[0].checksum } });
  assert.equal((await request(path)).candidates[0].reviewed, true);
  availability.set(monday, "<main><p>Se encontró una versión nueva del documento.</p></main>");
  const newest = await scan();
  assert.equal(newest.candidates[0].reviewed, false);
  assert.equal(newest.history.length, 2);
  assert.deepEqual((await request("drafts/cambios")).pieces, []);
});

test("Audio y PPT se comprueban desde el sitio temporal, protegen la elección editorial y quedan en borrador", async t => {
  const id = "2028-q1";
  const rootUrl = "https://" + host + "/recursos/";
  const mondayAudio = rootUrl + "leccion-01-lunes.mp3";
  const manualAudio = rootUrl + "audio-elegido.mp3";
  const pptUrl = rootUrl + "2028t101.pptx";
  const ppt = await readFile(new URL("../../public/recursos/2026-q4/ppt/leccion-09.pptx", import.meta.url));
  const mp3 = Buffer.alloc(11_000);
  mp3.writeUInt32BE(0xfffb9064);
  let hasSlides = false;
  const downloaded = [];
  const download = async address => {
    downloaded.push(address);
    const url = new URL(address);
    if (address === mondayAudio) return { bytes: mp3, url, contentType: "audio/mpeg" };
    if (address === pptUrl && hasSlides) return { bytes: ppt, url, contentType: "application/octet-stream" };
    if (address !== rootUrl) return { missing: true, url };
    return { bytes: Buffer.from('<main><a href="leccion-01-lunes.mp3">Lección 1 lunes</a>' +
      '<a href="leccion-01-martes.mp3">Lección 1 martes</a><a href="2028t101.pptx">PPT lección 1</a></main>'), url, contentType: "text/html" };
  };
  let initial = applyChange(loadSnapshot(root), "quarter.create", {
    year: 2028, quarterNumber: 1, title: "Trimestre de ensayo", startDate: "2028-01-01",
  });
  for (const type of ["audio", "ppt"]) initial = applyChange(initial, "resource.index", { quarterId: id, type, url: rootUrl, mode: "manual" });
  initial = applyChange(initial, "resource.upsert", { quarterId: id, role: "daily-audio", type: "audio", title: "Audio seleccionado",
    lessonNumber: 1, dayId: "martes", url: manualAudio, editorSelected: true });
  const request = await browserRequest(t, initial, download);
  const path = type => "drafts/cambios/media-source/" + id + "/" + type;
  const scan = type => request(path(type), { method: "POST" });
  const first = await scan("audio");
  assert.equal(first.incorporated.length, 1);
  const firstWeek = first.draft.draft.snapshot.quarters[id].lessons[0];
  assert.equal(firstWeek.days.find(day => day.id === "lunes").audio.url, mondayAudio);
  assert.equal(firstWeek.days.find(day => day.id === "martes").audio.url, manualAudio);
  assert.ok(!downloaded.includes(rootUrl + "leccion-01-martes.mp3"));
  assert.equal((await scan("ppt")).incorporated.length, 0);
  hasSlides = true;
  const second = await scan("ppt");
  assert.equal(second.incorporated.length, 1);
  const slides = second.draft.draft.snapshot.quarters[id].resources.find(resource => resource.role === "weekly-presentation");
  assert.equal(slides.storage, "local");
  assert.equal(slides.source.url, pptUrl);
  const attachment = await request("drafts/cambios/preview-resource/" + slides.checksum);
  assert.equal(attachment.size, ppt.length);
  assert.equal(initial.quarters[id].resources.length, 1);
  assert.equal((await request(path("ppt"))).history.length, 2);
  assert.ok(second.draft.pieces.some(piece => piece.id === id + "/recursos"));

  const automatic = applyChange(initial, "resource.index", { quarterId: id, type: "audio", url: rootUrl, mode: "automatic" });
  const scheduled = (await scanIndexes(automatic, { download, report: () => {} })).snapshot.quarters[id];
  assert.equal(scheduled.lessons[0].days.find(day => day.id === "lunes").audio.url, mondayAudio);
  assert.equal(scheduled.lessons[0].days.find(day => day.id === "martes").audio.url, manualAudio);
});

test("un hallazgo asignado a un día importa solo su lectura y señala contradicciones", () => {
  const snapshot = loadSnapshot(root);
  const selected = { quarterId, lessonId, dayId: "miercoles", element: "day", level: "day" };
  const fragment = { text: "Cita Mateo 6:19-7:9.", suggestedDayId: "miercoles", suggestedLessonNumber: 3,
    title: "Lectura del miércoles" };
  const job = { status: "ready", items: [{ status: "ready", result: { fragments: [fragment] } }] };
  assert.equal(automaticImportAssignments(job, selected, snapshot).assignments[0].dayId, "miercoles");
  fragment.suggestedDayId = "martes";
  assert.match(automaticImportAssignments(job, selected, snapshot).reason, /difieren de Miércoles/);
});

test("editar el destino mientras corre la automatización conserva la regla nueva y descarta resultados antiguos", async () => {
  const { download, availability } = fixture();
  const base = applyChange(loadSnapshot(root), "resource.review-source", schedule);
  const initial = (await scanIndexes(base, { download, report: () => {} })).snapshot;
  const edited = applyChange(initial, "resource.review-source", { ...schedule, scope: { lessonId, dayId: "viernes" } });
  availability.set(friday, "<main><p>Primer viernes encontrado</p></main>");
  const latest = (await scanIndexes(initial, { download, report: () => {} })).snapshot;
  const merged = mergeEditorialSnapshot(initial, edited, latest).quarters[quarterId].resourceAutomation;
  assert.equal(merged.reviewSources[0].scope.dayId, "viernes");
  assert.equal(merged.reviewSourceResults[schedule.id], undefined);
});
