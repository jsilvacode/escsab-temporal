import config from "./site-config.json";
import type { ManagedEditorialImage } from "@app-types/lesson";

export type NavSection = "home" | "lessons" | "resources" | "beliefs" | "bible" | "archive" | "custom";
export type NavItem = {
  section: NavSection;
  label: string;
  href: string;
  external?: boolean;
  visible?: boolean;
  mobile?: boolean;
  desktop?: boolean;
  mobileMenu?: boolean;
};

type Palette = "clasica" | "azul" | "oliva";
type ReadingFont = "literata" | "lora" | "georgia";

export type SiteWidget = {
  id: string;
  type: "weekly-presentation" | "teacher-reading" | "complementary-book" | "reavivados"
    | "friday-reading" | "resource-library" | "notice" | "link" | "materials";
  title: string;
  enabled: boolean;
  placement?: "sidebar";
  quarterId?: string;
  dayId?: string;
  text?: string;
  href?: string;
};

type FeaturedLink = {
  label: string;
  description: string;
  href: string;
  iconUrl?: string;
};

export type SidebarBanner = {
  id: string;
  title: string;
  description: string;
  href: string;
  image: string;
  imageAsset?: ManagedEditorialImage;
  alt: string;
  play?: boolean;
  visible?: boolean;
};

export type BeliefsPresentation = {
  eyebrow?: string;
  title?: string;
  description?: string;
  creditLabel?: string;
  creditUrl?: string;
  editionLabel?: string;
  editionUrl?: string;
  categories?: { id: string; title?: string; image?: string; alt?: string }[];
  cards?: { slug: string; title?: string; summary?: string }[];
};

export type ReaderSettings = { bibleCredit?: string; commentaryCredit?: string; articleCredit?: string };

export type SiteConfig = {
  schemaVersion: number;
  navigation: NavItem[];
  appearance?: {
    brand?: { name?: string; tagline?: string; logo?: string; logoAsset?: ManagedEditorialImage };
    header?: { image?: string; imageAsset?: ManagedEditorialImage };
    sidebarHeading?: string;
    sidebarBanners?: SidebarBanner[];
    library?: { title?: string; eyebrow?: string; subtitle?: string; materialsTitle?: string; emptyLabel?: string;
      image?: string; imageAlt?: string; imageAsset?: ManagedEditorialImage };
    archive?: { title?: string; description?: string };
  };
  beliefs?: BeliefsPresentation;
  readers?: ReaderSettings;
  theme: { palette: Palette; readingFont: ReadingFont; accent?: string };
  widgets: SiteWidget[];
  seo: { title: string; description: string; image: string; imageAsset?: ManagedEditorialImage;
    imageAlt?: string; favicon?: string; faviconAsset?: ManagedEditorialImage };
  footer: { brand: string; credits: string; featuredTitle?: string; links: FeaturedLink[] };
};

export const siteConfig = config as SiteConfig;

const palettes: Record<Palette, Record<string, string>> = {
  clasica: {},
  azul: { "--color-navy-900": "#113354", "--color-navy-800": "#174a6e", "--color-blue-700": "#316395" },
  oliva: { "--color-navy-900": "#233f35", "--color-navy-800": "#385747", "--color-blue-700": "#396857" },
};

const readingFonts: Record<ReadingFont, string | undefined> = {
  literata: undefined,
  lora: 'Lora, Georgia, "Times New Roman", serif',
  georgia: 'Georgia, "Times New Roman", serif',
};

export function siteThemeStyle(theme = siteConfig.theme): Record<string, string> {
  const { palette, readingFont, accent } = theme;
  const font = readingFonts[readingFont];
  return {
    ...palettes[palette],
    ...(font ? { "--font-reading": font } : {}),
    ...(accent && /^#[a-f\d]{6}$/i.test(accent) ? { "--color-gold-500": accent } : {}),
  };
}
