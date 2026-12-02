import { siteConfig, type NavItem, type NavSection } from "./siteConfig";

export type { NavItem, NavSection };

export function quarterNavItems(quarterId?: string, navigation = siteConfig.navigation): NavItem[] {
  const navItems = navigation.filter(item => item.visible !== false);
  if (!quarterId) return navItems;
  const base = `/trimestres/${encodeURIComponent(quarterId)}`;
  return navItems.map(item => ({ ...item, href: item.section === "home" && item.href === "/" ? base
    : item.section === "lessons" && item.href === "/#lessons-heading" ? `${base}/#lessons-heading`
    : item.section === "resources" && item.href === "/recursos" ? `${base}/recursos` : item.href }));
}
