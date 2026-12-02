import { PlacedStudyResources } from "@components/resources/PlacedStudyResources";
import type { SiteWidget } from "@data/siteConfig";
import type { Lesson, LessonDay, Quarter } from "@app-types/lesson";
import type { Resource } from "@app-types/resource";
import { getReavivados } from "@lib/reavivados";
import { resourcesUrl } from "@lib/quarterRoutes";
import { legacyLessonResource, studyMaterialGroups } from "@lib/resourcePlacements";

type Props = {
  quarter: Quarter;
  lesson: Lesson;
  activeDay?: LessonDay;
  resources: Resource[];
  widgets: SiteWidget[];
};

export function StudyWidgets({ quarter, lesson, activeDay, resources, widgets }: Props) {
  const quarterId = quarter.id;
  const ppt = legacyLessonResource(resources, lesson.number, "weekly-presentation");
  const materials = activeDay ? studyMaterialGroups(resources, widgets, quarterId, lesson.number, activeDay)
    : { general: [], named: [] };
  const allAttachments = resources.filter(resource => !resource.placements && resource.type === "attachment" && resource.url && resource.url !== "#");
  const lessonAttachments = allAttachments.filter(resource => resource.role === "weekly-attachment" && resource.lessonNumber === lesson.number);
  const attachments = lessonAttachments.filter(resource => !resource.dayId);
  const otherAttachments = [
    { title: "Material del día", resources: lessonAttachments.filter(resource => resource.dayId && resource.dayId === activeDay?.id) },
    { title: "Material del trimestre", resources: allAttachments.filter(resource => resource.role === "general-attachment") },
  ].filter(group => group.resources.length);
  const teacher = legacyLessonResource(resources, lesson.number, "teacher-reading");
  const book = legacyLessonResource(resources, lesson.number, "complementary-book-reading");
  const friday = legacyLessonResource(resources, lesson.number, "friday-reading");
  const reading = activeDay?.date ? getReavivados(activeDay.date, quarter.reavivados) : undefined;
  const readingUrl = reading?.bookId && reading.chapter
    ? "https://www.santabiblia.cloud/read/" + reading.bookId + "/" + reading.chapter : undefined;
  const visibleWidgets = widgets.filter(widget =>
    widget.enabled
    && (!widget.quarterId || widget.quarterId === quarterId)
    && (!widget.dayId || widget.dayId === activeDay?.id)
    && (widget.type !== "materials" || materials.named.some(group => group.id === widget.id))
    && (widget.type !== "friday-reading" || activeDay?.id === "viernes")
    && (widget.type !== "complementary-book" || book || quarter.resourceAutomation?.complementaryBookDiscovery),
  );
  const articleFor = {
    "teacher-reading": { resource: teacher, title: "Guía de estudio" },
    "complementary-book": { resource: book?.type === "article" ? book : undefined, title: "Capítulo " + lesson.number },
    "friday-reading": { resource: friday, title: "Lectura complementaria" },
  };

  if (!visibleWidgets.length && !otherAttachments.length && !materials.general.length) return null;
  return (
    <aside className="right-rail" aria-label="Material complementario">
      {visibleWidgets.map(widget => {
        if (widget.type === "materials") {
          const group = materials.named.find(item => item.id === widget.id);
          return group && <PlacedStudyResources key={widget.id} resources={group.resources} title={group.title} />;
        }
        if (widget.type === "resource-library") {
          return <section className="study-widget" key={widget.id}><a className="resource-all-link" href={resourcesUrl(quarterId)}>{widget.title} →</a></section>;
        }
        if (widget.type === "weekly-presentation") {
          return (
            <section className="study-widget" key={widget.id}>
              <h3>{widget.title}</h3>
              {ppt ? (
                <div className="resource-sidebar-list">
                  <a className="sidebar-ppt-card" href={ppt.url} download={ppt.external ? undefined : true}
                    target={ppt.external ? "_blank" : undefined} rel={ppt.external ? "noopener noreferrer" : undefined}>
                    <span className="sidebar-ppt-cover"><img src="/images/covers/ppt-cover.svg" alt="PPT" width="72" height="88" loading="lazy" /></span>
                    <strong className="sidebar-ppt-title">{ppt.title}</strong>
                    <span className="sidebar-ppt-action">{ppt.external ? "Abrir →" : "Descargar ↓"}</span>
                  </a>
                </div>
              ) : (
                <div className="sidebar-ppt-card ppt-unavailable">
                  <span className="sidebar-ppt-cover"><img src="/images/covers/ppt-cover.svg" alt="PPT" width="72" height="88" loading="lazy" style={{ opacity: 0.35 }} /></span>
                  <strong className="sidebar-ppt-title">Presentación PPT</strong>
                  <span className="sidebar-ppt-action">Próximamente</span>
                </div>
              )}
              {attachments.map(resource => (
                <a key={resource.id} className="sidebar-ppt-card" href={resource.url} download={resource.originalName ?? true}>
                  <span className="sidebar-ppt-cover"><img src="/images/covers/pdf-cover.svg" alt="" width="72" height="88" loading="lazy" /></span>
                  <strong className="sidebar-ppt-title">{resource.title}</strong>
                  <span className="sidebar-ppt-action">Descargar ↓</span>
                </a>
              ))}
            </section>
          );
        }
        if (widget.type === "reavivados") {
          return (
            <section className="study-widget" key={widget.id}>
              <h3>{widget.title}</h3>
              {readingUrl ? (
                <a className="reavivados-button" href={readingUrl} target="_blank" rel="noopener noreferrer">
                  <span className="reavivados-label">Lectura de hoy</span>
                  <span className="reavivados-reading">{reading?.reading}</span>
                  <span className="reavivados-cta">Leer en Santa Biblia →</span>
                </a>
              ) : (
                <div className="reavivados-card">
                  <span className="reavivados-icon" aria-hidden="true">📖</span>
                  <div><strong>Lectura de hoy</strong><p>{reading?.reading ?? "Consulta el plan de lectura"}</p></div>
                </div>
              )}
            </section>
          );
        }
        if (widget.type === "notice" || widget.type === "link") {
          const external = widget.href?.startsWith("https://");
          return (
            <section className="study-widget" key={widget.id}>
              <h3>{widget.title}</h3>
              {widget.text && <p className="muted">{widget.text}</p>}
              {widget.href && <a className="resource-all-link" href={widget.href} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>Abrir enlace →</a>}
            </section>
          );
        }
        const { resource, title } = articleFor[widget.type];
        return (
          <section className="study-widget" key={widget.id}>
            <h3>{widget.title}</h3>
            {resource ? (
              <button type="button" className="sidebar-ppt-card" data-article-url={resource.url} data-article-title={resource.title}>
                <span className="sidebar-ppt-cover"><img src="/images/covers/article-cover.svg" alt="" width="72" height="88" loading="lazy" /></span>
                <strong className="sidebar-ppt-title">{title}</strong>
                <span className="sidebar-ppt-action">Leer →</span>
              </button>
            ) : (
              <div className="sidebar-ppt-card ppt-unavailable">
                <span className="sidebar-ppt-cover"><img src="/images/covers/article-cover.svg" alt="" width="72" height="88" loading="lazy" style={{ opacity: 0.35 }} /></span>
                <strong className="sidebar-ppt-title">{title}</strong>
                <span className="sidebar-ppt-action">Próximamente</span>
              </div>
            )}
          </section>
        );
      })}
      <PlacedStudyResources resources={materials.general} />
      {otherAttachments.map(({ title, resources }) => (
        <section className="study-widget" key={title}>
          <h3>{title}</h3>
          {resources.map(resource => (
            <a key={resource.id} className="sidebar-ppt-card" href={resource.url} download={resource.originalName ?? true}>
              <span className="sidebar-ppt-cover"><img src="/images/covers/pdf-cover.svg" alt="" width="72" height="88" loading="lazy" /></span>
              <strong className="sidebar-ppt-title">{resource.title}</strong>
              <span className="sidebar-ppt-action">Descargar ↓</span>
            </a>
          ))}
        </section>
      ))}
    </aside>
  );
}
