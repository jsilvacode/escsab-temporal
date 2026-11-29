import { findBibleReferenceMatches } from "../../src/lib/bibleReferenceParser.ts";
import { applyChange, CatalogError } from "./catalog-model.mjs";

function sourceMetadata(item, fragment) {
  const result = item.result;
  const page = String(fragment.location).match(/p[aá]gina\s+(\d+)/i);
  return {
    kind: result.kind === "pdf" ? "local-pdf" : result.kind, sha256: result.sha256,
    file: result.name, url: result.originUrl, location: fragment.location,
    ...(page ? { pages: [Number(page[1]), Number(page[1])] } : {}),
    language: "es", reviewStatus: "reviewed",
  };
}

export function assignImportedFragment(snapshot, job, data) {
  const item = Number.isInteger(data.item) ? job.items[data.item] : null;
  const part = Number.isInteger(data.fragment) ? item?.result?.fragments[data.fragment] : null;
  if (!part) throw new CatalogError("Elige un fragmento extraído de esta importación.");
  const title = data.title ?? part.title;
  const content = data.contentMarkdown ?? part.text;
  if (data.contentType === "quarter-introduction" || part.suggestedContentType === "quarter-introduction") {
    return applyChange(snapshot, "quarter.update", {
      quarterId: data.quarterId,
      description: content,
      introduction: {
        ...(title ? { subtitle: title } : {}),
        contentSource: sourceMetadata(item, part),
        studyReferences: referenceLabels([title, content].filter(Boolean).join("\n")),
      },
    });
  }
  const date = data.date ?? (job.target ? undefined : part.suggestedDate);
  // The editor confirms the assignment. Only the parser generates reference objects.
  let next = snapshot;
  const lessonTitle = data.lessonTitle ?? part.suggestedLessonTitle;
  if (lessonTitle) {
    next = applyChange(next, "lesson.update", { quarterId: data.quarterId, lessonId: data.lessonId, title: lessonTitle });
  }
  return applyChange(next, "day.update", {
    quarterId: data.quarterId, lessonId: data.lessonId, dayId: data.dayId,
    ...(title ? { title } : {}), ...(date ? { date } : {}),
    contentMarkdown: content,
    ...(data.keyVerseText !== undefined || part.suggestedKeyVerse?.text ? { keyVerseText: data.keyVerseText ?? part.suggestedKeyVerse.text } : {}),
    ...(data.keyVerseReference !== undefined || part.suggestedKeyVerse?.reference ? { keyVerseReference: data.keyVerseReference ?? part.suggestedKeyVerse.reference } : {}),
    studyReferences: data.studyReferences ?? referenceLabels([title, content].filter(Boolean).join("\n")),
    contentSource: sourceMetadata(item, part),
  });
}

export function automaticImportAssignments(job, target, snapshot) {
  if (job?.status !== "ready" || !Array.isArray(job.items) || job.items.some(item => item.status !== "ready")) {
    return { ready: false, reason: "El archivo todavía no terminó de analizarse." };
  }
  const quarter = snapshot?.quarters?.[target?.quarterId];
  if (!quarter) return { ready: false, reason: "No se encontró el trimestre seleccionado." };
  const fragments = job.items.flatMap((item, itemIndex) =>
    (item.result?.fragments ?? []).map((fragment, fragmentIndex) => ({ item, itemIndex, fragment, fragmentIndex })));

  if (target.element === "introduction") {
    const matches = fragments.filter(({ fragment }) => fragment.suggestedContentType === "quarter-introduction");
    if (fragments.length !== 1 || matches.length !== 1) {
      return { ready: false, reason: "No se reconoció una única introducción del trimestre." };
    }
    const { fragment, itemIndex, fragmentIndex } = matches[0];
    if (!String(fragment.text ?? "").trim()) {
      return { ready: false, reason: "La introducción no contiene texto legible; revisa el archivo antes de guardar." };
    }
    if (job.items[itemIndex].result?.warnings?.length || fragment.warnings?.length) {
      return { ready: false, reason: "El análisis de la introducción detectó puntos que requieren revisión." };
    }
    return { ready: true, assignments: [{ contentType: "quarter-introduction", item: itemIndex,
      fragment: fragmentIndex, quarterId: quarter.id, title: fragment.title || undefined,
      contentMarkdown: fragment.text ?? "" }] };
  }

  if (target.element !== "lesson") return { ready: false, reason: "Este destino requiere una revisión manual." };
  const lesson = quarter.lessons?.find(item => item.id === target.lessonId);
  if (!lesson || lesson.days?.length !== 7) return { ready: false, reason: "La lección seleccionada no tiene siete días." };
  if (job.items.some(item => item.result?.warnings?.length) || fragments.some(({ fragment }) => fragment.warnings?.length)) {
    return { ready: false, reason: "El análisis detectó puntos que requieren revisión antes de guardar la lección." };
  }

  const byDay = new Map();
  for (const { fragment, itemIndex, fragmentIndex } of fragments) {
    const destination = fragment.destination;
    if (!destination || destination.quarterId !== quarter.id || destination.lessonId !== lesson.id) continue;
    if (!lesson.days.some(day => day.id === destination.dayId)) continue;
    if (byDay.has(destination.dayId)) {
      return { ready: false, reason: "El archivo contiene más de una sección para el mismo día." };
    }
    if (!String(fragment.text ?? "").trim()) {
      return { ready: false, reason: "Hay una sección sin contenido; revisa el archivo antes de guardarlo." };
    }
    const keyVerse = fragment.suggestedKeyVerse;
    byDay.set(destination.dayId, {
      item: itemIndex, fragment: fragmentIndex, quarterId: quarter.id, lessonId: lesson.id,
      dayId: destination.dayId, title: fragment.title || undefined,
      date: destination.date || fragment.suggestedDate || undefined,
      contentMarkdown: fragment.text,
      ...(destination.dayId === lesson.days[0].id && fragment.suggestedLessonTitle
        ? { lessonTitle: fragment.suggestedLessonTitle } : {}),
      ...(keyVerse?.reference ? { keyVerseReference: keyVerse.reference.display ?? keyVerse.reference } : {}),
      ...(keyVerse?.text ? { keyVerseText: keyVerse.text } : {}),
    });
  }
  if (fragments.length !== 7) {
    return { ready: false, reason: `Se reconocieron ${fragments.length} secciones; una lección completa debe tener exactamente 7.` };
  }
  if (byDay.size !== 7) {
    return { ready: false, reason: `Se reconocieron ${byDay.size} de 7 días. Revisa el resultado antes de guardar.` };
  }
  return { ready: true, assignments: lesson.days.map(day => byDay.get(day.id)) };
}

export function referenceLabels(text) {
  return [...new Set(findBibleReferenceMatches(text).flatMap(({ reference }) => {
    if (reference.chapter < 1 || (reference.display.includes(":") && reference.verseStart < 1)) return [];
    if (reference.verseEnd !== undefined && reference.verseEnd < reference.verseStart) return [];
    if (reference.crossChapter && (reference.crossChapter.chapter <= reference.chapter || reference.crossChapter.verseEnd < 1)) return [];
    return [reference.display];
  }))].slice(0, 150);
}

export function importDestination(snapshot, scope, fragment) {
  if (scope?.element === "introduction" ||
    (scope?.element === "lesson" && fragment.suggestedContentType === "quarter-introduction")) return null;
  const quarter = snapshot.quarters[scope?.quarterId];
  if (!quarter) return null;
  const lessons = scope.level === "quarter" ? quarter.lessons : quarter.lessons.filter(lesson => lesson.id === scope.lessonId);
  const matching = lessons.flatMap(lesson => lesson.days.filter(day => {
    if (scope.level === "day") return day.id === scope.dayId;
    if (fragment.suggestedDate && day.date === fragment.suggestedDate) return true;
    return day.id === fragment.suggestedDayId &&
      (scope.level === "week" || lesson.number === fragment.suggestedLessonNumber);
  }).map(day => ({ quarterId: quarter.id, year: quarter.year, lessonId: lesson.id, dayId: day.id, date: day.date })));
  return matching.length === 1 ? matching[0] : null;
}

export function suggestImportDestinations(result, snapshot, target) {
  if (!target) return result;
  result.fragments = result.fragments.map(fragment => {
    const destination = importDestination(snapshot, target, fragment);
    return destination ? { ...fragment, destination } : fragment;
  });
  return result;
}
