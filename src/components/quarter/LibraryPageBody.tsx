import { ReaderHero } from "@components/layout/ReaderHero";
import { LibraryMaterials } from "@components/resources/LibraryMaterials";
import { libraryPresentation } from "@data/siteAppearance.mjs";
import type { SiteConfig } from "@data/siteConfig";
import type { Quarter } from "@app-types/lesson";
import type { Resource } from "@app-types/resource";
import { quarterUrl } from "@lib/quarterRoutes";

export function LibraryPageBody({ quarter, site, resources }: { quarter: Quarter; site: SiteConfig; resources: Resource[] }) {
  const library = libraryPresentation(site, quarter);
  return <>
    <nav className="breadcrumb" aria-label="Trimestre">
      <a href="/trimestres">Trimestres</a><span>›</span><a href={quarterUrl(quarter.id)}>{quarter.dateRange}</a>
    </nav>
    <ReaderHero title={library.title} eyebrow={library.eyebrow} subtitle={library.subtitle} image={library.image} imageAlt={library.imageAlt} />
    <LibraryMaterials resources={resources} collections={quarter.libraryCollections} title={library.materialsTitle} emptyLabel={library.emptyLabel} />
  </>;
}
