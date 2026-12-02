import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createBrowserRequest } from "../browser/transport.mjs";
import { applyChange, applyDueActivation, loadSnapshot, publicationIssues, resourceAssetUrls } from "../lib/catalog.mjs";
import { pendingEditorialPieces, projectEditorialSelection, releasePages, reverseEditorialPublication } from "../lib/editorial-selection.mjs";
import { editorialResourcePath, mergeEditorialSnapshot } from "../lib/publication-model.mjs";
import { resolveSiteImages } from "../lib/site-images.mjs";
import { readerQuarter } from "../../src/lib/editorialVisibility.mjs";
import { introductionDetails, libraryPresentation, pageMetadata } from "../../src/data/siteAppearance.mjs";
import { findBibleReferenceMatches } from "../../src/lib/bibleReferenceParser.ts";
import { groupReadingLines } from "../../src/lib/readingMarkdown.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const quarterId = "2027-q1";
const lessonId = "leccion-01";
const intro = quarterId + "/intro";
const lessonPiece = quarterId + "/" + lessonId;
const asset = { name: "portada.png", sha256: "sha256:" + "a".repeat(64), sizeBytes: 65, kind: "image" };

function newQuarter(base) {
  return applyChange(base, "quarter.create", { year: 2027, quarterNumber: 1,
    startDate: "2026-12-26", title: "Primer trimestre de prueba" });
}

function introAndLesson(base) {
  let draft = newQuarter(base);
  draft = applyChange(draft, "quarter.update", {
    quarterId, description: "Introducción que sí se puede publicar.", coverImageAsset: asset,
    introduction: { subtitle: "Introducción", author: "Autora de prueba" },
  });
  draft = applyChange(draft, "lesson.update", { quarterId, lessonId, title: "Lectura de prueba", imageAsset: asset });
  for (const day of draft.quarters[quarterId].lessons[0].days) {
    draft = applyChange(draft, "day.update", { quarterId, lessonId, dayId: day.id,
      contentMarkdown: "Lectura privada para " + day.dayName + ". Mateo 6:19-7:9." });
  }
  return draft;
}

test("la marca, la portada de biblioteca y el favicon viajan con la pieza de apariencia", () => {
  const base = loadSnapshot(root);
  const input = {
    appearance: { brand: { name: "Marca de ensayo", logoAssetId: "logo" },
      library: { title: "Recursos revisados", imageAssetId: "logo" } },
    seo: { title: "Escuela de ensayo", description: "Descripción de ensayo", faviconAssetId: "logo" },
  };
  assert.throws(() => resolveSiteImages(input, () => undefined), /Selecciona otra vez/);
  const appearance = applyChange(base, "site.update", resolveSiteImages(input, id => id === "logo" && asset));
  const withBeliefs = applyChange(appearance, "site.update", {
    beliefs: { title: "Creencias para el estudio", cards: [{ slug: "las-sagradas-escrituras", title: "La Escritura" }] },
    readers: { bibleCredit: "Crédito de prueba" },
  });
  const live = projectEditorialSelection(base, withBeliefs, ["site"]);
  const targets = [live.site.appearance.brand.logo, live.site.appearance.library.image, live.site.seo.favicon];
  assert.equal(targets.length, new Set(targets).size);
  for (const url of targets) {
    assert.match(editorialResourcePath(url), /^public\/images\/editorial\/site\//);
    assert.ok(resourceAssetUrls(live).some(entry => entry.url === url && entry.sha256 === asset.sha256));
  }
  assert.equal(pageMetadata(live.site, { path: "/" }).favicon, targets[2]);
  assert.equal(libraryPresentation(live.site, live.quarters["2026-q4"]).title, "Recursos revisados");
  assert.deepEqual(live.site.beliefs, base.site.beliefs);
  assert.deepEqual(live.site.readers, base.site.readers);
  const cleared = applyChange(live, "site.update", { appearance: { brand: { logo: "" } } });
  assert.ok(!resourceAssetUrls(cleared).some(entry => entry.url === targets[0]));
});

test("la vista histórica conserva el video al editar la introducción y cada día conserva su foto", () => {
  const base = loadSnapshot(root);
  const id = "2026-q3";
  const historicalLessonId = base.quarters[id].lessons[0].id;
  const oldIntroduction = introductionDetails(base.quarters[id]);
  const edited = applyChange(base, "quarter.update", { quarterId: id, introduction: { author: "Autora de prueba histórica" } });
  assert.equal(introductionDetails(edited.quarters[id]).videoUrl, oldIntroduction.videoUrl);
  const shown = applyChange(edited, "day.update", {
    quarterId: id, lessonId: historicalLessonId, dayId: "sabado", imageAsset: asset, imageAlt: "Fotografía de prueba", subtitle: "Lectura de prueba",
  });
  const selected = projectEditorialSelection(base, shown, [id + "/" + historicalLessonId + "/sabado"]);
  const saturday = selected.quarters[id].lessons[0].days[0];
  assert.equal(saturday.imageAlt, "Fotografía de prueba");
  assert.equal(saturday.image, saturday.imageAsset.url);
  assert.ok(resourceAssetUrls(selected).some(entry => entry.url === saturday.image));
  assert.equal(selected.quarters[id].lessons[0].days[1].image, base.quarters[id].lessons[0].days[1].image);
  assert.deepEqual(selected.quarters[id].introduction, base.quarters[id].introduction);
});

test("publicar solo introducción deja la lección y las dos imágenes en el borrador", () => {
  const base = loadSnapshot(root);
  const draft = introAndLesson(base);
  const selected = projectEditorialSelection(base, draft, [intro]);
  assert.equal(selected.registry.activeCatalog, base.registry.activeCatalog);
  assert.equal(selected.quarters[quarterId].lessons[0].days[0].date, "2026-12-26");
  assert.equal(selected.quarters[quarterId].description, "Introducción que sí se puede publicar.");
  assert.equal(selected.quarters[quarterId].coverImage, undefined);
  assert.equal(selected.quarters[quarterId].lessons[0].image, undefined);
  assert.deepEqual(readerQuarter(selected.quarters[quarterId], true).lessons, []);
  assert.ok(!JSON.stringify(selected).includes("Lectura privada para"));
  assert.deepEqual(resourceAssetUrls(selected), resourceAssetUrls(base));
  assert.ok(pendingEditorialPieces(selected, draft).some(piece => piece.id === lessonPiece));
  assert.ok(!pendingEditorialPieces(selected, draft).some(piece => piece.id === intro));
});

test("un día elegido abre su propia ruta y el resto de la lección puede enviarse después", () => {
  const base = loadSnapshot(root);
  const draft = introAndLesson(base);
  const id = lessonPiece + "/viernes";
  const partial = projectEditorialSelection(base, draft, [id]);
  const q = readerQuarter(partial.quarters[quarterId], true);
  assert.deepEqual(q.lessons.map(item => item.days.map(day => day.id)), [["viernes"]]);
  assert.equal(q.lessons[0].title, "Lectura de prueba");
  assert.equal(partial.quarters[quarterId].description, "");
  assert.deepEqual(releasePages(partial, pendingEditorialPieces(base, draft).filter(piece => piece.id === id)),
    ["/trimestres/2027-q1/lecciones/leccion-01/viernes/"]);
  const week = projectEditorialSelection(partial, draft, [lessonPiece]);
  assert.equal(readerQuarter(week.quarters[quarterId], true).lessons[0].days.length, 7);
  assert.ok(resourceAssetUrls(week).some(item => item.url.startsWith("/images/editorial/2027-q1/leccion-01-")));
  assert.deepEqual(publicationIssues(week, { allowPartialNonActive: true }), []);
  assert.throws(() => projectEditorialSelection(base, draft, [id + "/invalido"]), /selección cambió/i);
});

test("un recurso concurrente se conserva al preparar y confirmar una publicación parcial", () => {
  const base = loadSnapshot(root);
  const draft = introAndLesson(base);
  const selected = projectEditorialSelection(base, draft, [intro]);
  const updated = structuredClone(base);
  const q = updated.quarters["2026-q4"];
  q.lessons.at(-1).days[0].audio = { url: "https://example.org/actualizacion.mp3" };
  const deployed = mergeEditorialSnapshot(base, selected, updated);
  const merged = mergeEditorialSnapshot(selected, draft, deployed);
  assert.equal(merged.quarters["2026-q4"].lessons.at(-1).days[0].audio.url, "https://example.org/actualizacion.mp3");
  assert.match(merged.quarters[quarterId].lessons[0].days[0].contentMarkdown, /Lectura privada/);
  assert.equal(merged.quarters[quarterId].description, selected.quarters[quarterId].description);
});

test("entrar, guardar, deshacer y recargar funcionan sin enviar datos a GitHub", async t => {
  const base = loadSnapshot(root);
  globalThis.location = new URL("https://escsab-temporall.vercel.app/admin/");
  globalThis.document = { documentElement: { hasAttribute: name => name === "data-cms-staging" } };
  t.after(() => { delete globalThis.location; delete globalThis.document; });
  let stored;
  let unlocked;
  const storedImages = new Map();
  const vault = {
    get unlocked() { return unlocked; },
    exists: async () => Boolean(stored),
    unlock: async (_, initial) => { unlocked = true; stored ??= structuredClone(initial); },
    lock: () => { unlocked = false; },
    getAsset: async checksum => storedImages.get(checksum),
    putAsset: async (bytes, checksum) => { storedImages.set(checksum, bytes); },
    transact: async operation => {
      const data = structuredClone(stored);
      const { value, write } = await operation(data) ?? {};
      if (write) stored = data;
      return value;
    },
  };
  let deployed = { snapshot: base, commit: "a".repeat(40) };
  let localCandidate;
  const verifyPages = [];
  const createGitHub = t.mock.fn(() => ({
    validate: async () => ({ main: deployed.commit }),
    prepare: async ({ snapshot }) => {
      localCandidate = snapshot;
      return { candidate: "b".repeat(40), main: deployed.commit, branch: "cms/publicar/ficticia", queuedAt: new Date().toISOString() };
    },
    submit: async () => {},
    check: async () => ({ state: "deploying" }),
    includes: async (head, candidate) => head === candidate,
  }));
  const open = () => createBrowserRequest({ open: async () => vault, readDeployed: async () => deployed,
    createGitHub, checkPage: async path => { verifyPages.push(path); return true; } });
  let request = await open();
  const post = (path, data) => request(path, { method: "POST", data });
  const login = () => post("login", { username: "rmedina", password: "clave ficticia de test" });
  await login();
  assert.deepEqual((await request("drafts/cambios")).pieces, []);
  const change = (version, action, data) => post("drafts/cambios/change", { version, action, data });
  let { draft } = await change(1, "quarter.create", {
    year: 2027, quarterNumber: 1, startDate: "2026-12-26", title: "Trimestre test",
  });
  ({ draft } = await change(draft.version, "quarter.update", { quarterId, description: "Texto local" }));
  await assert.rejects(change(draft.version - 1, "quarter.update", { quarterId, description: "Edición desactualizada" }), /otra pestaña/);
  const result = await post("drafts/cambios/undo-local", { version: draft.version });
  assert.equal(result.draft.snapshot.quarters[quarterId].description, "");
  ({ draft } = await change(result.draft.version, "quarter.update", { quarterId, description: "Texto local que se publica" }));
  await post("logout", {});
  request = await open();
  await login();
  assert.equal((await request("drafts/cambios")).draft.snapshot.quarters[quarterId].description, "Texto local que se publica");
  assert.equal(createGitHub.mock.callCount(), 0);

  await post("publication/connect", { token: "github_pat_" + "a".repeat(40) });
  ({ draft } = await change(draft.version, "day.update", { quarterId, lessonId, dayId: "sabado", contentMarkdown: "Contenido pendiente" }));
  assert.equal(createGitHub.mock.callCount(), 1);
  const sent = await post("drafts/cambios/publish", { version: draft.version, pieces: [intro] });
  assert.equal(sent.release.state, "submitting");
  assert.equal(localCandidate.quarters[quarterId].lessons[0].days[0].contentMarkdown, "");
  assert.equal((await post("drafts/cambios/check", {})).release.state, "validating");
  deployed = { snapshot: localCandidate, commit: "b".repeat(40) };
  const finished = await post("drafts/cambios/check", {});
  assert.equal(finished.release.state, "published");
  assert.deepEqual(verifyPages, ["/trimestres/2027-q1/"]);
  assert.equal(finished.draft.snapshot.quarters[quarterId].lessons[0].days[0].contentMarkdown, "Contenido pendiente");
  assert.equal(finished.pieces.some(piece => piece.id === intro), false);

  const contents = await readFile(new URL("../../public/images/covers/cover-biblia.png", import.meta.url));
  const form = new FormData();
  form.append("file", new File([contents], "logo-de-ensayo.png", { type: "image/png" }));
  const upload = await post("drafts/cambios/assets", form);
  const identity = await change(finished.draft.version, "site.update", { appearance: { brand: { logoAssetId: upload.asset.id } } });
  const { logo, logoAsset } = identity.draft.snapshot.site.appearance.brand;
  assert.match(logo, /^\/images\/editorial\/site\/logo-.*\.png$/);
  const preview = await request("drafts/cambios/preview-image/" + logoAsset.sha256);
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), contents);
  assert.equal(deployed.snapshot.site.appearance?.brand?.logo, undefined);
});

test("el lector mantiene filas, casillas de respuesta y el orden del texto", () => {
  const groups = groupReadingLines(["Párrafo", "| Cita | Respuesta |", "| --- | --- |", "| Daniel 2:28 | ____ |", "# Cierre"]);
  assert.deepEqual(groups.map(group => group.kind), ["line", "table", "line"]);
  assert.deepEqual(groups[1].rows, [["Daniel 2:28", "____"]]);
});

test("la vigencia en pruebas puede programarse o aplicarse por separado con contenido legible", () => {
  const base = loadSnapshot(root);
  const draft = introAndLesson(base);
  const options = { allowTestActivation: true, allowPartialNonActive: true };
  const preview = projectEditorialSelection(base, draft, [intro]);
  const schedule = applyChange(draft, "quarter.schedule", { quarterId, date: "2027-01-10" }, options);
  const staged = projectEditorialSelection(preview, schedule, ["vigencia"]);
  assert.equal(staged.registry.activeCatalog, base.registry.activeCatalog);
  assert.deepEqual(staged.registry.scheduledActivation, { quarterId, date: "2027-01-10" });
  assert.deepEqual(publicationIssues(staged, options), []);
  assert.ok(publicationIssues(staged).length);
  assert.equal(applyDueActivation(staged, new Date("2027-01-10T02:59:00Z"), options), null);
  const activated = applyDueActivation(staged, new Date("2027-01-10T03:00:00Z"), options);
  assert.equal(activated.registry.activeCatalog, "src/data/quarters/2027-q1.json");
  assert.deepEqual(publicationIssues(activated, options), []);
  assert.deepEqual(readerQuarter(activated.quarters[quarterId], true).lessons, []);
  const manual = applyChange(draft, "quarter.activate", { quarterId }, options);
  assert.equal(projectEditorialSelection(preview, manual, ["vigencia"]).registry.activeCatalog, activated.registry.activeCatalog);
  assert.throws(() => applyChange(newQuarter(base), "quarter.activate", { quarterId }, options), /al menos una lectura/);
});

test("las citas con coma conservan el capítulo y los rangos pueden pasar al siguiente", () => {
  const spans = findBibleReferenceMatches("Dan. 7:13, 22; Mateo 6:19-7:9.");
  assert.deepEqual(spans.map(({ reference }) => [reference.chapter, reference.verseStart]), [[7, 13], [7, 22], [6, 19]]);
  assert.deepEqual(spans.at(-1).reference.crossChapter, { chapter: 7, verseEnd: 9 });
});

test("revertir la introducción que creó el trimestre conserva una lección publicada después", () => {
  const base = loadSnapshot(root);
  const draft = introAndLesson(base);
  const withIntro = projectEditorialSelection(base, draft, [intro]);
  const withLesson = projectEditorialSelection(withIntro, draft, [lessonPiece]);
  const reverted = reverseEditorialPublication(base, withIntro, withLesson);
  assert.equal(reverted.quarters[quarterId].description, "");
  assert.equal(reverted.quarters[quarterId].lessons[0].title, "Lectura de prueba");
  assert.equal(readerQuarter(reverted.quarters[quarterId], true).lessons[0].days.length, 7);
  assert.equal(reverted.registry.activeCatalog, base.registry.activeCatalog);
  assert.deepEqual(reverseEditorialPublication(base, withIntro, withIntro), base);
});
