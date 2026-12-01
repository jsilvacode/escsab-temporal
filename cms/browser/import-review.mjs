import { assignImportedFragment, importPiece, partForAssignment } from "../lib/lesson-import.mjs";
import { sameEditorialValue } from "../lib/publication-model.mjs";
import { digest } from "./vault.mjs";

const encoder = new TextEncoder();
const labels = {
  title: "Título", body: "Texto e imágenes", author: "Autor", authorBio: "Biografía",
  verse: "Versículo para memorizar", date: "Fecha", lessonTitle: "Título de la lección",
};

export const importPieceKey = ({ quarterId, lessonId, dayId, contentType }) =>
  contentType === "quarter-introduction" ? quarterId + "/intro" : [quarterId, lessonId, dayId].join("/");

function scopeFor(job, data) {
  const { part } = partForAssignment(job, data);
  return {
    quarterId: data.quarterId,
    ...(data.contentType === "quarter-introduction" || part.suggestedContentType === "quarter-introduction"
      ? { contentType: "quarter-introduction" } : { lessonId: data.lessonId, dayId: data.dayId }),
  };
}

function body(text, reading) {
  return {
    text: text?.trim() ?? "",
    images: (reading?.readingImages ?? []).map(image => [image.id, image.name, image.asset?.sha256 ?? null]),
    ...(!text?.trim() && reading?.contentBlocks?.length && { blocks: reading.contentBlocks }),
  };
}

function fieldsFor(piece) {
  const { quarter, lesson, day, introduction } = piece;
  const intro = quarter.introduction;
  if (introduction) return {
    title: intro?.subtitle ?? "", body: body(quarter.description, intro),
    author: intro?.author ?? "", authorBio: intro?.authorBio ?? "",
  };
  return {
    title: day.title === day.dayName ? "" : day.title ?? "",
    body: body(day.contentMarkdown, day),
    verse: day.keyVerse ? [day.keyVerse.text ?? "", day.keyVerse.reference?.display ?? ""] : [],
    date: day.date ?? "",
    lessonTitle: /^Lección\s+\d+$/i.test(lesson.title) ? "" : lesson.title,
  };
}

function excerpt(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter(Boolean).join(" · ");
  const text = value.text.replace(/!\[([^\[\]\n]*)\]\(cms-imagen:imagen-\d+\)/g, "$1 [imagen]") || value.blocks?.map(block => block.text ?? block.alt ?? block.reference?.display).filter(Boolean).join("\n\n");
  const names = value.images.map(([, name]) => name);
  return [text, names.length && "Imágenes: " + names.join(", ")].filter(Boolean).join("\n\n");
}

function suppliedFields(job, data, part) {
  const fields = ["body"];
  if (data.title ?? part.title) fields.push("title");
  if (part.suggestedAuthor) fields.push("author");
  if (part.suggestedAuthorBio) fields.push("authorBio");
  if (data.keyVerseText !== undefined || data.keyVerseReference !== undefined || part.suggestedKeyVerse) fields.push("verse");
  if (data.date ?? (!job.target && part.suggestedDate)) fields.push("date");
  if (data.lessonTitle ?? part.suggestedLessonTitle) fields.push("lessonTitle");
  return fields;
}

const hash = value => digest(encoder.encode(JSON.stringify(value)));

async function classifyChange(name, current, incoming, proposedHash, oldHash, sameOriginal) {
  if (name === "body" && current.text === incoming.text && sameEditorialValue(current.blocks, incoming.blocks)
    && current.images.every(([id, file, sha]) => !sha || incoming.images.some(image => sameEditorialValue(image, [id, file, sha])))) {
    return "add";
  }
  if (oldHash === proposedHash || sameOriginal && !oldHash) return "keep";
  if (!excerpt(current) || name === "body" && !current.text && !current.blocks?.length && !current.images.length) return "add";
  return oldHash && oldHash === await hash(current) ? "replace" : "conflict";
}

export async function compareImport(snapshot, job, assignments) {
  if (!Array.isArray(assignments) || !assignments.length || assignments.length > 105) {
    throw new Error("Selecciona las lecturas que quieres importar.");
  }
  const seen = new Set();
  const review = [];
  for (const data of assignments) {
    const scope = scopeFor(job, data);
    const key = importPieceKey(scope);
    if (seen.has(key)) throw new Error("Asigna una sola sección a cada día.");
    seen.add(key);
    const { item, part } = partForAssignment(job, data);
    const existing = importPiece(snapshot, scope);
    const source = (existing.introduction ? existing.quarter.introduction : existing.day)?.contentSource;
    const baseline = source?.fingerprints ?? {};
    const before = fieldsFor(existing);
    const after = fieldsFor(importPiece(assignImportedFragment(snapshot, job, data), scope));
    const fingerprints = { ...baseline };
    const fields = [];
    const sha = item.result.sha256;
    const original = sha && (sha.startsWith("sha256:") ? sha : "sha256:" + sha);
    for (const name of suppliedFields(job, data, part)) {
      if (!Object.hasOwn(after, name)) continue;
      const incoming = after[name];
      const current = before[name];
      // An image attached inside the editor remains a local correction until
      // the source itself supplies an image at that position.
      const proposed = name === "body" && part.readingImages?.length
        ? { ...incoming, images: incoming.images.map(([id, file, sha]) =>
          [id, file, part.readingImages.some(image => image.id === id && image.asset) ? sha : null]) }
        : incoming;
      const proposedHash = await hash(proposed);
      fingerprints[name] = proposedHash;
      if (sameEditorialValue(current, incoming)) continue;
      const sameOriginal = original && source?.sha256 === original;
      const oldHash = baseline[name];
      const kind = await classifyChange(name, current, incoming, proposedHash, oldHash, sameOriginal);
      fields.push({ name, label: labels[name], kind, before: excerpt(current), after: excerpt(incoming) });
    }
    review.push({ key, scope, label: existing.introduction ? "Introducción" : existing.day.dayName,
      fields, fingerprints, sameOriginal: Boolean(original && source?.sha256 === original), data });
  }
  return review;
}

const introFields = ["subtitle", "author", "authorBio", "contentSource", "readingImages", "studyReferences"];
const dayFields = ["title", "date", "contentMarkdown", "contentSource", "readingImages", "keyVerse", "studyReferences"];

function pick(record, fields) {
  return Object.fromEntries(fields.filter(field => Object.hasOwn(record, field)).map(field => [field, record[field]]));
}

export function importVersion(snapshot, scope) {
  const { quarter, lesson, day, introduction } = importPiece(snapshot, scope);
  if (introduction) return { description: quarter.description, reading: pick(quarter.introduction ?? {}, introFields) };
  return { reading: pick(day, dayFields), lessonTitle: lesson.title };
}

function restoreFields(target, previous, fields) {
  for (const field of fields) {
    if (Object.hasOwn(previous, field)) target[field] = structuredClone(previous[field]);
    else delete target[field];
  }
}

export function restoreImportVersion(snapshot, record) {
  const next = structuredClone(snapshot);
  const { quarter, day, lesson, introduction } = importPiece(next, record.scope);
  const { before, appliedLessonTitle } = record;
  if (introduction) {
    quarter.description = before.description;
    const intro = quarter.introduction ?? {};
    restoreFields(intro, before.reading, introFields);
    if (Object.keys(intro).length) quarter.introduction = intro;
    else delete quarter.introduction;
  } else {
    const date = day.date;
    restoreFields(day, before.reading, dayFields);
    if (lesson.title === appliedLessonTitle) lesson.title = before.lessonTitle;
    if (lesson.days[0] === day && lesson.startDate === date) lesson.startDate = day.date;
    if (lesson.days.at(-1) === day && lesson.endDate === date) lesson.endDate = day.date;
  }
  return next;
}
