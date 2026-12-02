import { quarterResourceList } from "../../src/lib/resourcePlacements.ts";
import { hasDayReading } from "../../src/lib/editorialVisibility.mjs";
import { applyChange } from "./catalog-model.mjs";
import { mergeEditorialSnapshot, sameEditorialValue } from "./publication-model.mjs";

const quarterMetadata = ["title", "subtitle", "dateRange", "keyVerse", "coverImage", "coverImageAlt", "coverImageAsset", "coverPosition"];
const introduction = ["description", "introduction"];
const materials = ["resources", "reavivados", "resourceAutomation", "libraryCollections"];

function fields(object, names) {
  return Object.fromEntries(names.filter(name => Object.hasOwn(object, name)).map(name => [name, object[name]]));
}

function without(object, ...names) {
  return Object.fromEntries(Object.entries(object).filter(([name]) => !names.includes(name)));
}

function updateFields(target, source, names) {
  for (const name of names) {
    if (Object.hasOwn(source, name)) target[name] = structuredClone(source[name]);
    else delete target[name];
  }
}

function emptyQuarter(base, quarter) {
  return applyChange(base, "quarter.create", {
    year: quarter.year, quarterNumber: quarter.quarterNumber, title: quarter.title,
    startDate: quarter.lessons[0].startDate ?? quarter.lessons[0].days[0].date, lessonCount: quarter.lessons.length,
  }).quarters[quarter.id];
}

const lessonText = lesson => ({
  ...without(lesson, "resources"),
  days: lesson.days.map(day => without(day, "audio", "resources")),
});

const quarterMaterials = quarter => ({
  ...fields(quarter, materials),
  lessons: quarter.lessons.map(lesson => ({
    id: lesson.id, ...fields(lesson, ["resources"]),
    days: lesson.days.map(day => ({ id: day.id, ...fields(day, ["audio", "resources"]) })),
  })),
});

const byId = (items, id) => items.find(item => item.id === id);
const activation = ["activeCatalog", "scheduledActivation"];

function usedWidgetIds(quarter) {
  return new Set(quarterResourceList(quarter).flatMap(resource =>
    (resource.placements ?? []).filter(place => place.surface === "study" && place.widgetId).map(place => place.widgetId)));
}

function addWidgets(site, widgets) {
  const list = site.widgets ??= [];
  for (const widget of widgets) if (!byId(list, widget.id)) list.push(structuredClone(widget));
}

function operations(base, draft) {
  const pieces = new Map();
  const offer = (id, label, apply, info = {}) => pieces.set(id, { id, label, apply, ...info });
  const compare = (before, after) => !sameEditorialValue(before, after);

  const siteProperties = [...new Set([...Object.keys(base.site), ...Object.keys(draft.site)])].filter(key => key !== "beliefs" && key !== "readers");
  if (compare(fields(base.site, siteProperties), fields(draft.site, siteProperties))) {
    offer("site", "Estructura y apariencia del sitio", output => updateFields(output.site, draft.site, siteProperties));
  }
  if (compare(base.site.beliefs, draft.site.beliefs)) {
    offer("site/creencias", "Presentación de las creencias", output => updateFields(output.site, draft.site, ["beliefs"]));
  }
  if (compare(base.site.readers, draft.site.readers)) {
    offer("site/lectores", "Créditos de los lectores", output => updateFields(output.site, draft.site, ["readers"]));
  }
  for (const { id, status, catalog } of draft.registry.quarters) {
    const quarter = draft.quarters[id];
    const existing = base.quarters[id];
    const previous = existing ?? emptyQuarter(base, quarter);
    const previousStatus = byId(base.registry.quarters, id)?.status ?? "draft";
    const info = { quarterId: id, quarterTitle: quarter.title };
    function ensure(output) {
      if (!output.quarters[id]) {
        output.quarters[id] = structuredClone(previous);
        output.registry.quarters.push({ id, catalog, status: "draft" });
        output.registry.quarters.sort((a, b) => a.id.localeCompare(b.id));
      }
      return output.quarters[id];
    }
    if (!existing || compare(fields(previous, quarterMetadata), fields(quarter, quarterMetadata))) {
      offer(id + "/portada", "Portada y ficha del trimestre", output => updateFields(ensure(output), quarter, quarterMetadata), info);
    }
    if (compare(fields(previous, introduction), fields(quarter, introduction))) {
      offer(id + "/intro", "Introducción", output => updateFields(ensure(output), quarter, introduction), info);
    }
    if (status !== previousStatus) {
      offer(id + "/estado", "Estado del trimestre", output => {
        ensure(output);
        byId(output.registry.quarters, id).status = status;
      }, info);
    }
    for (const lesson of quarter.lessons) {
      const oldLesson = byId(previous.lessons, lesson.id);
      if (!oldLesson || !compare(lessonText(oldLesson), lessonText(lesson))) continue;
      const key = id + "/" + lesson.id;
      const lessonInfo = { ...info, lessonId: lesson.id };
      offer(key, "Lección " + lesson.number + " · " + lesson.title, output => {
        const target = byId(ensure(output).lessons, lesson.id);
        const meta = without(lesson, "resources", "days");
        updateFields(target, meta, [...new Set([...Object.keys(without(target, "resources", "days")), ...Object.keys(meta)])]);
        for (const day of lesson.days) {
          const targetDay = byId(target.days, day.id);
          const reading = without(day, "audio", "resources");
          updateFields(targetDay, reading, [...new Set([...Object.keys(without(targetDay, "audio", "resources")), ...Object.keys(reading)])]);
        }
      }, lessonInfo);
      for (const day of lesson.days) {
        const oldDay = byId(oldLesson.days, day.id);
        const reading = without(day, "audio", "resources");
        if (!oldDay || !compare(without(oldDay, "audio", "resources"), reading)) continue;
        offer(key + "/" + day.id, "Lección " + lesson.number + " · " + day.dayName, output => {
          const target = byId(ensure(output).lessons, lesson.id);
          if (!target.title || /^Lección \d+$/i.test(target.title)) target.title = lesson.title;
          const targetDay = byId(target.days, day.id);
          updateFields(targetDay, reading, [...new Set([...Object.keys(without(targetDay, "audio", "resources")), ...Object.keys(reading)])]);
        }, { ...lessonInfo, dayId: day.id, parent: key });
      }
    }
    if (compare(quarterMaterials(previous), quarterMaterials(quarter))) {
      const needed = usedWidgetIds(quarter);
      const widgets = (draft.site.widgets ?? []).filter(widget => widget.type === "materials" && needed.has(widget.id)
        && !byId(base.site.widgets ?? [], widget.id));
      offer(id + "/recursos", "Biblioteca, fuentes y materiales", output => {
        const target = ensure(output);
        updateFields(target, quarter, materials);
        for (const lesson of quarter.lessons) {
          const oldLesson = byId(target.lessons, lesson.id);
          updateFields(oldLesson, lesson, ["resources"]);
          for (const day of lesson.days) updateFields(byId(oldLesson.days, day.id), day, ["audio", "resources"]);
        }
        addWidgets(output.site, widgets);
      }, { ...info, ...(widgets.length && { dependentWidgets: widgets.map(widget => widget.title) }) });
    }
  }
  if (compare(fields(base.registry, activation), fields(draft.registry, activation))) {
    offer("vigencia", "Vigencia del trimestre", output => {
      updateFields(output.registry, draft.registry, activation);
      const catalogs = [output.registry.activeCatalog];
      if (output.registry.scheduledActivation) {
        const scheduled = byId(draft.registry.quarters, output.registry.scheduledActivation.quarterId);
        if (scheduled) catalogs.push(scheduled.catalog);
      }
      for (const catalog of catalogs) {
        const entry = output.registry.quarters.find(item => item.catalog === catalog);
        const edited = draft.registry.quarters.find(item => item.catalog === catalog);
        if (entry && edited?.status === "published") entry.status = "published";
      }
    });
  }
  return pieces;
}

export function pendingEditorialPieces(base, draft) {
  return Array.from(operations(base, draft).values(), ({ apply, ...piece }) => piece);
}

export function projectEditorialSelection(base, draft, ids) {
  if (!Array.isArray(ids) || !ids.length) throw new Error("Marca al menos una pieza para publicar.");
  const pieces = operations(base, draft);
  const selected = new Set(ids);
  if (selected.size > pieces.size || [...selected].some(id => !pieces.has(id))) {
    throw new Error("La selección cambió. Vuelve a revisar las piezas pendientes.");
  }
  const output = structuredClone(base);
  for (const [id, piece] of pieces) if (selected.has(id)) piece.apply(output);
  output.years = [...new Set([...base.years, ...Object.values(output.quarters).map(quarter => quarter.year)])].sort((a, b) => a - b);
  return output;
}

export function reverseEditorialPublication(before, after, latest) {
  const desired = structuredClone(before);
  for (const entry of after.registry.quarters) {
    const { id, catalog } = entry;
    if (Object.hasOwn(before.quarters, id) || !Object.hasOwn(latest.quarters, id)) continue;
    const live = latest.quarters[id];
    const liveEntry = byId(latest.registry.quarters, id);
    const stillNeeded = !sameEditorialValue(live, after.quarters[id])
      || !sameEditorialValue(liveEntry, entry)
      || latest.registry.activeCatalog === catalog || latest.registry.scheduledActivation?.quarterId === id;
    if (!stillNeeded) continue;

    // A later publication reused the quarter created by this one. Revert the
    // selected editorial content but keep the calendar that later edits need.
    desired.quarters[id] = emptyQuarter(before, after.quarters[id]);
    desired.registry.quarters.push(structuredClone(entry));
    desired.registry.quarters.sort((a, b) => a.id.localeCompare(b.id));
    if (!desired.years.includes(live.year)) desired.years.push(live.year);
    desired.years.sort((a, b) => a - b);
  }
  const reverted = mergeEditorialSnapshot(after, desired, latest);
  // A subsequent material can reuse a widget introduced by this publication.
  const stillUsed = new Set(Object.values(reverted.quarters).flatMap(quarter => [...usedWidgetIds(quarter)]));
  const added = new Set((after.site.widgets ?? []).filter(widget => !byId(before.site.widgets ?? [], widget.id)).map(widget => widget.id));
  addWidgets(reverted.site, (latest.site.widgets ?? []).filter(widget => widget.type === "materials" &&
    added.has(widget.id) && stillUsed.has(widget.id)));
  return reverted;
}

export function releasePages(snapshot, pieces) {
  return [...new Set(pieces.flatMap(({ quarterId, lessonId, dayId, id }) => {
    if (id === "site") return ["/", "/recursos/", "/trimestres/"];
    if (!quarterId) return id === "site/creencias" ? "/creencias/" : "/";
    const home = "/trimestres/" + quarterId + "/";
    if (id.endsWith("/recursos")) return home + "recursos/";
    const lesson = snapshot.quarters[quarterId].lessons.find(item => item.id === lessonId);
    const day = lesson?.days.find(item => (!dayId || item.id === dayId) && hasDayReading(item));
    return day ? home + "lecciones/" + lesson.id + "/" + day.id + "/" : home;
  }))];
}
