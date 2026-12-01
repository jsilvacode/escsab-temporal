import { findBibleReferenceMatches } from "../../src/lib/bibleReferenceParser.ts";
import { applyChange, CatalogError } from "./catalog-model.mjs";

function sourceMetadata(item, fragment) {
  const result = item.result;
  const page = String(fragment.location).match(/p[aá]gina\s+(\d+)/i);
  return {
    kind: result.kind === "pdf" ? "local-pdf" : result.kind, sha256: result.sha256,
    file: result.name, url: result.originUrl, location: fragment.location,
    ...(page ? { pages: [Number(page[1]), Number(page[1])] } : {}),
    ...(fragment.sourceDateLabel && { printedDate: fragment.sourceDateLabel }),
    language: "es", reviewStatus: "reviewed",
  };
}

export function partForAssignment(job, data) {
  const item = Number.isInteger(data.item) ? job.items[data.item] : null;
  const part = Number.isInteger(data.fragment) ? item?.result?.fragments[data.fragment] : null;
  if (!part) throw new CatalogError("Elige un fragmento extraído de esta importación.");
  return { item, part };
}

export function matchingReadingImages(incoming = [], existing = []) {
  return incoming.map(image => {
    if (image.asset) return image;
    const sameName = existing.filter(candidate => candidate.name === image.name && candidate.asset);
    const names = new Set(sameName.map(candidate => candidate.asset.sha256));
    return names.size === 1 ? { ...image, asset: sameName[0].asset } : image;
  });
}

export function importPiece(snapshot, data) {
  const quarter = snapshot.quarters[data.quarterId];
  const introduction = data.contentType === "quarter-introduction";
  const lesson = !introduction && quarter?.lessons.find(item => item.id === data.lessonId);
  const day = lesson && lesson.days.find(item => item.id === data.dayId);
  if (!quarter || !introduction && !day) throw new CatalogError("La ficha de esa lectura ya no existe.");
  return { quarter, lesson, day, introduction };
}

export function assignImportedFragment(snapshot, job, data, { preserve = [], fingerprints } = {}) {
  const { item, part } = partForAssignment(job, data);
  if (part.suggestedContentType === "quarter-introduction") data = { ...data, contentType: "quarter-introduction" };
  const { quarter, day, introduction } = importPiece(snapshot, data);
  const existing = introduction ? quarter.introduction : day;
  const keeps = new Set(preserve);
  const previousTitle = introduction ? existing?.subtitle : day.title;
  const incomingTitle = data.title ?? part.title;
  const title = keeps.has("title") ? previousTitle : incomingTitle || previousTitle;
  const content = keeps.has("body") ? (introduction ? quarter.description : day.contentMarkdown) ?? ""
    : data.contentMarkdown ?? part.text;
  const readingImages = matchingReadingImages(part.readingImages, existing?.readingImages);
  const contentSource = { ...sourceMetadata(item, part), ...(fingerprints && { fingerprints }) };
  const changeTitle = !keeps.has("title") && incomingTitle;
  const changeBody = !keeps.has("body");
  const refreshReferences = changeBody || changeTitle;
  const references = refreshReferences && referenceLabels([title, content].filter(Boolean).join("\n"));
  if (introduction) {
    return applyChange(snapshot, "quarter.update", {
      quarterId: data.quarterId,
      ...(changeBody && { description: content }),
      introduction: {
        ...(changeTitle && { subtitle: title }),
        ...(!keeps.has("author") && part.suggestedAuthor && { author: part.suggestedAuthor }),
        ...(!keeps.has("authorBio") && part.suggestedAuthorBio && { authorBio: part.suggestedAuthorBio }),
        ...(changeBody && { readingImages }),
        contentSource,
        ...(references && { studyReferences: references }),
      },
    });
  }
  const date = !keeps.has("date") && (data.date ?? (job.target ? undefined : part.suggestedDate));
  const lessonTitle = !keeps.has("lessonTitle") && (data.lessonTitle ?? part.suggestedLessonTitle);
  let next = snapshot;
  if (lessonTitle) {
    next = applyChange(next, "lesson.update", { quarterId: data.quarterId, lessonId: data.lessonId, title: lessonTitle });
  }
  return applyChange(next, "day.update", {
    quarterId: data.quarterId, lessonId: data.lessonId, dayId: data.dayId,
    ...(changeTitle && { title }), ...(date && { date }),
    ...(changeBody && { contentMarkdown: content, readingImages }),
    ...(!keeps.has("verse") && (data.keyVerseText !== undefined || part.suggestedKeyVerse?.text)
      ? { keyVerseText: data.keyVerseText ?? part.suggestedKeyVerse.text } : {}),
    ...(!keeps.has("verse") && (data.keyVerseReference !== undefined || part.suggestedKeyVerse?.reference)
      ? { keyVerseReference: data.keyVerseReference ?? part.suggestedKeyVerse.reference } : {}),
    ...((references || data.studyReferences) && { studyReferences: data.studyReferences ?? references }),
    contentSource,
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
    const matches = fragments.filter(({ fragment }) => !fragment.suggestedDayId && !fragment.suggestedLessonNumber);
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

  if (!["lesson", "day"].includes(target.element)) return { ready: false, reason: "Este destino requiere una revisión manual." };
  const lesson = quarter.lessons?.find(item => item.id === target.lessonId);
  if (!lesson || lesson.days?.length !== 7) return { ready: false, reason: "La lección seleccionada no tiene siete días." };
  const declared = [...new Set(fragments.map(({ fragment, item }) =>
    fragment.suggestedLessonNumber ?? item.result?.sourceLessonNumber).filter(Boolean))];
  if (declared.some(number => number !== lesson.number)) {
    return { ready: false, reason: "Seleccionaste la lección " + lesson.number + ". El archivo indica " +
      (declared.length === 1 ? "la lección " : "las lecciones ") + declared.join(", ") + "." };
  }

  if (target.element === "day") {
    const day = lesson.days.find(value => value.id === target.dayId);
    const found = fragments[0];
    if (!day || fragments.length !== 1 || !found?.fragment.text?.trim() || found.fragment.warnings?.length ||
      found.item.result?.warnings?.length || found.fragment.suggestedContentType === "quarter-introduction") {
      return { ready: false, reason: "Este documento debe contener la lectura de un solo día." };
    }
    const { fragment, itemIndex, fragmentIndex } = found;
    if (fragment.suggestedDayId && fragment.suggestedDayId !== day.id ||
        fragment.suggestedDate && fragment.suggestedDate !== day.date ||
        fragment.suggestedMonthDay && fragment.suggestedMonthDay !== day.date?.slice(-5)) {
      return { ready: false, reason: "La fecha o el día del documento difieren de " + day.dayName + " en la lección " + lesson.number + "." };
    }
    return { ready: true, assignments: [{ item: itemIndex, fragment: fragmentIndex, quarterId: quarter.id,
      lessonId: lesson.id, dayId: day.id, contentMarkdown: fragment.text, title: fragment.title || undefined }] };
  }

  const seen = new Set();
  const ambiguous = new Set();
  const dated = new Map();
  const byDay = new Map();
  for (const { fragment, itemIndex, fragmentIndex } of fragments) {
    const destination = fragment.destination;
    if (!destination || destination.quarterId !== quarter.id || destination.lessonId !== lesson.id) continue;
    if (!lesson.days.some(day => day.id === destination.dayId)) continue;
    if (seen.has(destination.dayId)) {
      ambiguous.add(destination.dayId);
      continue;
    }
    seen.add(destination.dayId);
    if (!String(fragment.text ?? "").trim() || fragment.warnings?.length) continue;
    const date = destination.date;
    const differs = fragment.suggestedDate ? fragment.suggestedDate !== date
      : fragment.suggestedMonthDay && fragment.suggestedMonthDay !== date?.slice(-5);
    if (date && differs) {
      dated.set(destination.dayId, { printed: fragment.sourceDateLabel || fragment.suggestedDate, expected: date });
      continue;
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
  for (const key of ambiguous) byDay.delete(key);
  const assignments = lesson.days.map(day => byDay.get(day.id)).filter(Boolean);
  const missing = lesson.days.filter(day => !byDay.has(day.id)).map(day => day.dayName ?? day.id);
  const review = lesson.days.map(day => ({
    dayId: day.id, label: day.dayName ?? day.id,
    status: byDay.has(day.id) ? "Listo" : ambiguous.has(day.id) || dated.has(day.id) ? "Revisar" : "Pendiente",
    ...(dated.has(day.id) && dated.get(day.id)),
  }));
  if (ambiguous.size) {
    return { ready: false, assignments, review, reason: "El archivo contiene más de una sección para el mismo día. Revisa " + missing.join(", ") + "." };
  }
  if (dated.size) {
    return { ready: false, assignments, review, reason: "Las fechas del archivo y del trimestre difieren. Revisa " + missing.join(", ") + "." };
  }
  if (fragments.length !== 7 || byDay.size !== 7 || job.items.some(item => item.result?.warnings?.length)) {
    return { ready: false, assignments, review, reason: missing.length
      ? "Se reconocieron " + byDay.size + " de 7 días. Revisa " + missing.join(", ") + "."
      : "Hay secciones adicionales o avisos que requieren revisión." };
  }
  return { ready: true, assignments };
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
    if (scope.element === "lesson" && fragment.suggestedDayId) return day.id === fragment.suggestedDayId;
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
