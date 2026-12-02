import type { Lesson } from "@app-types/lesson";
import { lessonUrl } from "@lib/quarterRoutes";

export function ReaderLessonCard({ lesson, quarterId, active }: { lesson: Lesson; quarterId: string; active?: boolean }) {
  const day = lesson.days[0];
  const className = ["lesson-card", active && "active", !day && "upcoming"].filter(Boolean).join(" ");
  const details = <>
    <div className="lesson-card-overlay" />
    <div className="lesson-card-body">
      <span className="lesson-number">Lección {lesson.number}</span>
      <h3>{lesson.title}</h3>
      <p>{lesson.dateRange}</p>
      <span className={day ? "card-link" : "card-link muted"}>{day ? "Leer lección" : "Próximamente"}</span>
    </div>
  </>;
  const style = lesson.image ? { backgroundImage: "url(" + JSON.stringify(lesson.image) + ")" } : undefined;
  if (!day) return <article className={className} style={style}>{details}</article>;
  const href = lessonUrl(quarterId, lesson.id, day.id);
  return <a className={className} href={href} style={style}
    data-share-url={href} data-share-title={lesson.title} data-share-text={`Lección ${lesson.number}: ${lesson.title} — ${lesson.dateRange}`}>
    {details}
  </a>;
}
