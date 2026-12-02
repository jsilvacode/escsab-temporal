export const defaultSidebarBanners = [
  {
    id: "dialogo-biblico", title: "Diálogo Bíblico", description: "Resúmenes en video",
    href: "https://www.youtube.com/playlist?list=PLn19CCwh0uJwsZM3-89oEGdorLikq9hFS",
    image: "/images/covers/cover-dialogo-biblico.png", alt: "", play: true,
  },
  {
    id: "santa-biblia", title: "Santa Biblia", description: "Biblia online",
    href: "https://www.santabiblia.cloud", image: "/images/covers/cover-biblia.png", alt: "",
  },
];

export function siteBrand(site) {
  return {
    name: site.appearance?.brand?.name ?? site.seo.title,
    tagline: site.appearance?.brand?.tagline ?? "Un lugar de estudio",
    logo: site.appearance?.brand?.logo ?? "",
  };
}

export const defaultSidebarHeading = "Complementos para tu estudio diario";

export const libraryCopy = {
  title: "Biblioteca de Recursos", eyebrow: "Material complementario", subtitle: "Accede a guías y presentaciones",
  materialsTitle: "Biblioteca del trimestre", emptyLabel: "Material complementario: Próximamente.",
};

export const archiveCopy = {
  title: "Trimestres de Escuela Sabática", description: "Consulta las lecciones y los recursos de cada trimestre.",
};

export function libraryPresentation(site, quarter) {
  const library = site.appearance?.library;
  const historicalImage = quarter.id === "2026-q4" ? quarter.coverImage ?? quarter.introduction?.image
    : "https://images.unsplash.com/photo-1521587760476-6c12a4b040da?auto=format&fit=crop&w=1600&q=80";
  return { ...libraryCopy, ...library, image: library?.image || historicalImage || quarter.coverImage };
}

export function archivePresentation(site) {
  return { ...archiveCopy, ...site.appearance?.archive };
}

export function introductionDetails(quarter) {
  const historical = quarter.id === "2026-q3" ? {
    subtitle: "Primera y Segunda a los Corintios",
    videoUrl: "/videos/invitacion-estudio-corintios.mp4",
    videoCaption: "Adenilton T. de Aguiar presenta los 13 temas del trimestre",
  } : {};
  return { ...historical, ...quarter.introduction };
}

export function quarterCoverImage(quarter) {
  const historical = quarter.id === "2026-q3" || quarter.id === "2026-q4";
  return quarter.coverImage || (historical ? introductionDetails(quarter).image : undefined);
}

export function pageMetadata(site, { title, description, image, path } = {}) {
  const { seo } = site;
  const pageTitle = title?.replace(/ \| Escuela Sabática$/, " | " + seo.title) || seo.title;
  const pageDescription = (path === "/" && seo.description) || description || seo.description
    || "Plataforma de lectura y estudio bíblico de la Escuela Sabática Adventista.";
  const pageImage = (path === "/" && seo.image) || image || seo.image || "/images/og-cover.svg";
  return {
    title: pageTitle, description: pageDescription, image: pageImage,
    imageAlt: pageImage === seo.image ? seo.imageAlt || pageTitle : pageTitle,
    favicon: seo.favicon || "/favicon.svg",
  };
}
