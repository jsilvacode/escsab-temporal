import type { NavItem, NavSection, SiteConfig } from "@data/siteConfig";
import { quarterNavItems } from "@data/navigation";
import { defaultSidebarBanners, defaultSidebarHeading, siteBrand } from "@data/siteAppearance.mjs";
import { NavIcon } from "./NavIcon";
import { SidebarBanners } from "./SidebarBanners";
import { SiteBrand } from "./SiteBrand";

type NavigationProps = { site: SiteConfig; activeSection?: NavSection; quarterId?: string };

export function SiteHeader({ site }: { site: SiteConfig }) {
  const image = site.appearance?.header?.image;
  return <header className="site-header" style={image ? { backgroundImage: "url(" + JSON.stringify(image) + ")" } : undefined}>
    <div className="header-inner">
      <SiteBrand {...siteBrand(site)} />
      <button className="hamburger" type="button" id="menu-toggle" aria-label="Abrir menú" aria-controls="sidebar" aria-expanded="false">
        <span /><span /><span />
      </button>
    </div>
  </header>;
}

function NavigationLink({ item, section, sidebar }: { item: NavItem; section?: NavSection; sidebar?: boolean }) {
  return <a className={sidebar ? "nav-item" : undefined} href={item.href}
    target={item.external ? "_blank" : undefined} rel={item.external ? "noopener noreferrer" : undefined}
    aria-current={!item.external && section === item.section ? "page" : undefined}
    data-nav-section={item.section}
    data-hide-desktop={sidebar && item.desktop === false ? "true" : undefined}
    data-hide-mobile={sidebar && item.mobileMenu === false ? "true" : undefined}>
    <NavIcon section={item.section} />
    <span>{item.label}</span>
  </a>;
}

export function SiteSidebar({ site, quarterId, activeSection = "home" }: NavigationProps) {
  return <aside className="sidebar" id="sidebar" aria-label="Navegación lateral">
    <div className="sidebar-brand">
      <button className="sidebar-close" type="button" id="sidebar-close" aria-label="Cerrar menú">✕</button>
    </div>
    <nav>
      {quarterNavItems(quarterId, site.navigation).map(item =>
        <NavigationLink key={item.section + "/" + item.href} item={item} section={activeSection} sidebar />)}
    </nav>
    <SidebarBanners banners={site.appearance?.sidebarBanners ?? defaultSidebarBanners}
      heading={site.appearance?.sidebarHeading ?? defaultSidebarHeading} />
  </aside>;
}

export function SiteMobileNavigation({ site, quarterId, activeSection = "home" }: NavigationProps) {
  return <nav className="mobile-bottom-nav" aria-label="Navegación móvil">
    {quarterNavItems(quarterId, site.navigation).filter(item => item.mobile ?? item.section !== "archive").map(item =>
      <NavigationLink key={item.section + "/" + item.href} item={item} section={activeSection} />)}
  </nav>;
}

export function SiteFooter({ site }: { site: SiteConfig }) {
  const { brand, credits, links, featuredTitle } = site.footer;
  return <>
    {links.length > 0 && <div className="site-end">
      <div className="section-separator" />
      <section className="featured-section" aria-labelledby="featured-heading">
        <div className="section-heading"><h2 id="featured-heading">{featuredTitle ?? "Enlaces destacados"}</h2></div>
        <div className="featured-grid">
          {links.map(({ label, href, description, iconUrl }, index) => {
            const external = href.startsWith("https://");
            return <a key={index + "/" + href} className="featured-card" href={href}
              target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>
              {iconUrl && <span className="featured-icon"><img src={iconUrl} alt="" width="32" height="32" /></span>}
              <div><strong>{label}</strong>{description && <span className="muted">{description}</span>}</div>
            </a>;
          })}
        </div>
      </section>
    </div>}
    <div className="footer-sep" />
    <footer className="site-footer">
      <span className="footer-brand">{brand}</span>
      {credits && <span className="footer-credits">{credits}</span>}
    </footer>
  </>;
}
