import type { Resource } from "@app-types/resource";

type Props = {
  resource: Resource;
  compact?: boolean;
};

const labels: Record<string, string> = {
  pdf: "PDF",
  ppt: "PPT",
  audio: "AUDIO",
  article: "ARTÍCULO",
  attachment: "ADJUNTO",
};

const typeColors: Record<string, string> = {
  pdf: "#a33b2b",
  ppt: "#6b7f5e",
  audio: "#316395",
  article: "#5b4a9e",
};
export function ResourceCard({ resource, compact = false }: Props) {
  const source = resource.source;
  const cover = ["audio", "ppt", "article"].includes(resource.type) ? resource.type : "pdf";
  return (
    <article className={"resource-card" + (compact ? " compact" : "")} data-type={resource.type}
      data-share-url={resource.url} data-share-title={resource.title}
      {...(resource.type === "article" ? { "data-article-url": resource.url, "data-article-title": resource.title } : {})}>
      <div className="resource-thumb">
        <img className="resource-cover" src={resource.thumbnail || "/images/covers/" + cover + "-cover.svg"} alt={resource.thumbnailAlt ?? ""} loading="lazy" />
        <span className="resource-badge-top" style={{ background: typeColors[resource.type] ?? "#334155" }}>
          {labels[resource.type] ?? resource.type.toUpperCase()}
        </span>
      </div>
      <div className="resource-body">
        <h3>{resource.title}</h3>
        <p>{resource.description ?? "Material descargable"}</p>
        {source?.provider && source.providerUrl && (
          <a className="resource-source" href={source.providerUrl} target="_blank" rel="noopener noreferrer">Fuente: {source.provider}</a>
        )}
        {source?.credit && <p className="resource-source">{source.credit}</p>}
        {resource.type === "article" ? (
          <button className="resource-link" type="button" data-article-url={resource.url} data-article-title={resource.title}>Leer artículo →</button>
        ) : resource.type === "audio" ? (
          <audio aria-label={resource.title} src={resource.url} preload="none" controls />
        ) : resource.external ? (
          <a className="resource-link" href={resource.url} target="_blank" rel="noopener noreferrer">Abrir recurso →</a>
        ) : (
          <a className="resource-link" href={resource.url} download={resource.originalName ?? true}>Descargar →</a>
        )}
      </div>
    </article>
  );
}
