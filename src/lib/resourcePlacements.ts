import type { LessonDay, Quarter } from "../types/lesson";
import type { Resource, ResourcePlacement, ResourceRole } from "../types/resource";

export function quarterResourceList(quarter: Quarter): Resource[] {
  return [
    ...(quarter.resources ?? []),
    ...quarter.lessons.flatMap(lesson => [
      ...(lesson.resources ?? []).map(resource => ({ ...resource, lessonNumber: resource.lessonNumber ?? lesson.number })),
      ...lesson.days.flatMap(day => (day.resources ?? []).map(resource => ({
        ...resource, lessonNumber: resource.lessonNumber ?? lesson.number, dayId: resource.dayId ?? day.id,
      }))),
    ]),
  ];
}

export function availableResource(resource: Resource) {
  return Boolean(resource.url && resource.url !== "#");
}

export function inLibrary(resource: Resource): boolean {
  if (resource.placements) return resource.placements.some(place => place.surface === "library");
  if (resource.role === "complementary-book-reading") return resource.type === "article";
  return resource.type !== "audio";
}

function inStudy(placement: ResourcePlacement, lessonNumber: number, dayId?: string): boolean {
  return placement.surface === "study"
    && (placement.lessonNumber === undefined || placement.lessonNumber === lessonNumber)
    && (placement.dayId === undefined || placement.dayId === dayId);
}

export function placedStudyResources(resources: Resource[], lessonNumber: number, dayId?: string): Resource[] {
  return resources.filter(resource => availableResource(resource)
    && resource.placements?.some(place => inStudy(place, lessonNumber, dayId)));
}

export function legacyLessonResource(resources: Resource[], lessonNumber: number, role: ResourceRole): Resource | undefined {
  return resources.find(resource => !resource.placements && resource.role === role
    && resource.lessonNumber === lessonNumber && availableResource(resource));
}

export function readingAudio(resources: Resource[], lessonNumber: number, day: LessonDay) {
  const exact = resources.find(resource => resource.role === "daily-audio" && availableResource(resource)
    && resource.placements?.some(place => place.surface === "study" && place.lessonNumber === lessonNumber && place.dayId === day.id));
  if (exact) {
    const original = day.audio?.url === exact.url ? day.audio : undefined;
    return {
      ...original, title: exact.title, url: exact.url,
      duration: exact.duration ?? original?.duration,
      narrator: exact.source?.credit || exact.source?.provider || original?.narrator,
    };
  }
  return resources.some(resource => resource.role === "daily-audio" && resource.placements && resource.url === day.audio?.url)
    ? undefined : day.audio;
}

const groups = [
  ["complementary-book", "Libro complementario"],
  ["lesson-complement", "Complemento del Viernes"],
  ["chapter-summary", "Resumen de capítulos"],
  ["teacher-reading", "Material para Maestros"],
  ["ppt", "PPT"],
  ["other", "Otros documentos"],
] as const;

export function libraryGroups(resources: Resource[]) {
  const categories = new Map<string, { id: string; label: string; resources: Resource[] }>(
    groups.map(([id, label]) => [id, { id, label, resources: [] }]),
  );
  for (const resource of resources) {
    if (!availableResource(resource) || !inLibrary(resource)) continue;
    const id = resource.collection ? "collection:" + resource.collection.toLocaleLowerCase("es")
      : resource.role === "complementary-book-reading" ? "complementary-book"
      : resource.type === "ppt" ? "ppt"
      : resource.role === "teacher-reading" ? "teacher-reading"
      : resource.role === "friday-reading" ? "lesson-complement"
      : resource.role === "general-reading" ? "chapter-summary" : "other";
    const group = categories.get(id) ?? { id, label: resource.collection ?? "Otros documentos", resources: [] };
    group.resources.push(resource);
    categories.set(id, group);
  }
  return [...categories.values()].filter(group => group.resources.length);
}
