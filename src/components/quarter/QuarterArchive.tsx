import { archivePresentation } from "@data/siteAppearance.mjs";
import type { SiteConfig } from "@data/siteConfig";
import { quarterUrl } from "@lib/quarterRoutes";

export type ArchiveEntry = {
  id: string;
  title: string;
  dateRange: string;
  image?: string;
  active?: boolean;
  draft?: boolean;
};

export function QuarterArchive({ entries, site }: { entries: ArchiveEntry[]; site: SiteConfig }) {
  const { title, description } = archivePresentation(site);
  return <>
    <h1>{title}</h1>
    {description && <p>{description}</p>}
    <div className="lessons-grid">
      {entries.map(quarter => <a key={quarter.id} className="lesson-card" href={quarterUrl(quarter.id)}
        style={quarter.image ? { backgroundImage: "url(" + JSON.stringify(quarter.image) + ")" } : undefined}>
        <div className="lesson-card-overlay" />
        <div className="lesson-card-body">
          <span>{quarter.active ? "Trimestre actual" : quarter.draft ? "En preparación · solo pruebas" : "Histórico"}</span>
          <h2>{quarter.title}</h2><p>{quarter.dateRange}</p><span className="card-link">Consultar trimestre →</span>
        </div>
      </a>)}
    </div>
  </>;
}
