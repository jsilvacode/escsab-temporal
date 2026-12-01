import type { Resource } from "@app-types/resource";

function StudyResource({ resource }: { resource: Resource }) {
  const cover = ["audio", "ppt", "article"].includes(resource.type) ? resource.type : "pdf";
  const thumbnail = <span className="sidebar-ppt-cover">
    <img src={resource.thumbnail || "/images/covers/" + cover + "-cover.svg"} alt={resource.thumbnailAlt ?? ""} width="72" height="88" loading="lazy" />
  </span>;
  const title = <strong className="sidebar-ppt-title">{resource.title}</strong>;
  if (resource.type === "article") {
    return (
      <button type="button" className="sidebar-ppt-card" data-article-url={resource.url} data-article-title={resource.title}>
        {thumbnail}{title}<span className="sidebar-ppt-action">Leer →</span>
      </button>
    );
  }
  if (resource.type === "audio") {
    return (
      <div className="placed-study-audio">
        {title}
        <audio aria-label={resource.title} src={resource.url} preload="none" controls />
      </div>
    );
  }
  return (
    <a className="sidebar-ppt-card" href={resource.url} download={resource.external ? undefined : resource.originalName ?? true}
      target={resource.external ? "_blank" : undefined} rel={resource.external ? "noopener noreferrer" : undefined}>
      {thumbnail}{title}<span className="sidebar-ppt-action">{resource.external ? "Abrir →" : "Descargar ↓"}</span>
    </a>
  );
}

export function PlacedStudyResources({ resources, title = "Material de estudio" }: { resources: Resource[]; title?: string }) {
  if (!resources.length) return null;
  return (
    <section className="study-widget">
      <h3>{title}</h3>
      <div className="resource-sidebar-list">
        {resources.map(resource => <StudyResource key={resource.id} resource={resource} />)}
      </div>
    </section>
  );
}
