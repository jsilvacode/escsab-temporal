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
