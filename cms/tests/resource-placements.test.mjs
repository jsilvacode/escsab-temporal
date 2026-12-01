import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { applyChange, loadSnapshot, resourceAssetUrls } from "../lib/catalog.mjs";
import { pendingEditorialPieces, projectEditorialSelection, reverseEditorialPublication } from "../lib/editorial-selection.mjs";
import { libraryGroups, placedStudyResources, quarterResourceList, readingAudio } from "../../src/lib/resourcePlacements.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const quarterId = "2026-q4";
const pdf = {
  quarterId, title: "Guía de estudio", type: "pdf", role: "general-reading", collection: "Guías de práctica",
  asset: { kind: "pdf", name: "guia.pdf", sizeBytes: 3030, sha256: "sha256:" + "3".repeat(64) },
};
const library = { surface: "library" };
const wednesday = { surface: "study", lessonNumber: 3, dayId: "miercoles" };
const week = { surface: "study", lessonNumber: 4 };
const listAt = (snapshot, lesson, dayId) => placedStudyResources(quarterResourceList(snapshot.quarters[quarterId]), lesson, dayId);
const libraryItems = snapshot => libraryGroups(quarterResourceList(snapshot.quarters[quarterId])).flatMap(group => group.resources);

test("un PDF ocupa biblioteca y un miércoles, puede moverse y conserva el mismo archivo", () => {
  const base = loadSnapshot(root);
  const draft = applyChange(base, "resource.upsert", { ...pdf, placements: [library, wednesday, wednesday] });
  const chosen = projectEditorialSelection(base, draft, [quarterId + "/recursos"]);
  const resource = libraryItems(chosen).find(item => item.title === pdf.title);
  assert.ok(resource);
  assert.deepEqual(resource.placements, [library, wednesday]);
  assert.equal(libraryGroups(quarterResourceList(chosen.quarters[quarterId])).find(group => group.label === pdf.collection)?.resources.length, 1);
  assert.deepEqual(listAt(chosen, 3, "miercoles").map(item => item.id), [resource.id]);
  assert.deepEqual(listAt(chosen, 3, "jueves"), []);
  assert.deepEqual(listAt(chosen, 4, "miercoles"), []);

  const edited = applyChange(chosen, "resource.upsert", { quarterId, id: resource.id, placements: [week, { ...week, dayId: "viernes" }] });
  assert.equal(libraryItems(edited).some(item => item.id === resource.id), false);
  for (const day of chosen.quarters[quarterId].lessons[3].days) assert.deepEqual(listAt(edited, 4, day.id).map(item => item.id), [resource.id]);
  assert.deepEqual(resourceAssetUrls(edited), resourceAssetUrls(chosen));
  assert.deepEqual(pendingEditorialPieces(chosen, edited).map(item => item.id), [quarterId + "/recursos"]);
  assert.deepEqual(reverseEditorialPublication(chosen, edited, edited), chosen);
});

test("las ubicaciones precisas rechazan un día sin lección u otro trimestre", () => {
  const base = loadSnapshot(root);
  assert.throws(() => applyChange(base, "resource.upsert", { ...pdf, placements: [{ surface: "study", dayId: "miercoles" }] }), /pertenecer a la lección/);
  assert.throws(() => applyChange(base, "resource.upsert", { ...pdf, placements: [{ surface: "study", lessonNumber: 99 }] }), /no existe/);
  assert.throws(() => applyChange(base, "resource.upsert", { ...pdf, placements: [{ surface: "library", lessonNumber: 1 }] }), /biblioteca/);
});

test("las ubicaciones explícitas del audio prevalecen y una entrega anterior conserva el audio habitual", () => {
  const base = loadSnapshot(root);
  const quarter = base.quarters[quarterId];
  const resource = quarterResourceList(quarter).find(item => item.role === "daily-audio");
  assert.ok(resource);
  const lesson = quarter.lessons.find(item => item.number === resource.lessonNumber);
  const day = lesson.days.find(item => item.id === resource.dayId);
  const other = lesson.days.find(item => item.id !== day.id);
  const updated = applyChange(base, "resource.upsert", { quarterId, id: resource.id,
    placements: [{ surface: "study", lessonNumber: lesson.number, dayId: other.id }] });
  assert.equal(readingAudio(quarterResourceList(quarter), lesson.number, day)?.url, day.audio?.url);
  const all = quarterResourceList(updated.quarters[quarterId]);
  assert.equal(readingAudio(all, lesson.number, day), undefined);
  assert.equal(readingAudio(all, lesson.number, other)?.url, resource.url);
  const restored = applyChange(updated, "resource.upsert", { quarterId, id: resource.id, placements: null });
  assert.equal(readingAudio(quarterResourceList(restored.quarters[quarterId]), lesson.number, other), other.audio);
});

test("editar la marca y ocultar los banners son cambios compatibles y con publicación propia", () => {
  const base = loadSnapshot(root);
  const branded = applyChange(base, "site.update", { appearance: { brand: { name: "Escuela prueba", tagline: "", logo: "/favicon.svg" } } });
  const draft = applyChange(branded, "site.update", { appearance: { sidebarBanners: [] } });
  assert.deepEqual(projectEditorialSelection(base, draft, ["site"]).site.appearance, {
    brand: { name: "Escuela prueba", tagline: "", logo: "/favicon.svg" },
    sidebarBanners: [],
  });
  assert.equal(base.site.appearance, undefined);
  assert.throws(() => applyChange(draft, "site.update", { appearance: { sidebarBanners: [{
    id: "privado", title: "Privado", href: "/admin/", image: "/favicon.svg",
  }] } }), /destino público/);
});
