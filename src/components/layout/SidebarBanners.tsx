import type { SidebarBanner } from "@data/siteConfig";

export function SidebarBanners({ banners, heading }: { banners: SidebarBanner[]; heading: string }) {
  const visible = banners.filter(banner => banner.visible !== false);
  if (!visible.length) return null;
  return (
    <div className="sidebar-covers">
      {heading && <h3 className="sidebar-complementos-heading">{heading}</h3>}
      {visible.map(banner => {
        const external = banner.href.startsWith("https://");
        return (
          <a key={banner.id} className="sidebar-cover-card" href={banner.href}
            target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>
            <span className="sidebar-cover-wrap">
              <img src={banner.image} alt={banner.alt} width="130" height="182" loading="lazy" />
              {banner.play && <span className="cover-play-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none" width="20" height="20" focusable="false">
                  <circle cx="12" cy="12" r="11" fill="#ff0033" opacity="0.9" />
                  <polygon points="10,7 10,17 17,12" fill="white" />
                </svg>
              </span>}
            </span>
            <span className="sidebar-cover-copy">
              <span className="cover-label">{banner.title}</span>
              {banner.description && <span className="cover-sublabel">{banner.description}</span>}
            </span>
          </a>
        );
      })}
    </div>
  );
}
