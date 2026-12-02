import catalog from "./beliefs/beliefs.es.json";
import type { BeliefsPresentation } from "./siteConfig";

export const beliefPresentationDefaults = {
  eyebrow: "Un recorrido de estudio",
  title: "28 creencias fundamentales",
  description: "Una fe para vivir cada día. Explora las enseñanzas bíblicas que compartimos los adventistas del séptimo día.",
  seoDescription: "Explora las 28 creencias fundamentales de los adventistas del séptimo día, con declaraciones oficiales, exposición ampliada y referencias bíblicas.",
  creditLabel: "Santa Biblia",
  creditUrl: "https://www.santabiblia.cloud/beliefs",
  editionLabel: "Consultar la edición digital de 2007",
  editionUrl: "https://assets.adventistconnect.org/angelesv/2026/01/26073640/28-Creencias-Fundamentales.pdf",
};

const categoryArtwork: Record<string, string> = {
  dios: "/images/beliefs/scriptures.webp",
  humanidad: "/images/beliefs/creation.webp",
  salvacion: "/images/beliefs/salvation.webp",
  iglesia: "/images/beliefs/church-v1.webp",
  "vida-cristiana": "/images/beliefs/christian-life-v1.webp",
  restauracion: "/images/beliefs/restoration-v1.webp",
};

export const beliefCategories = catalog.categories;
export const beliefEntries = catalog.beliefs;

export function describeBeliefCategory(id: string, presentation?: BeliefsPresentation) {
  const category = beliefCategories.find(item => item.id === id);
  const override = presentation?.categories?.find(item => item.id === id);
  return {
    title: override?.title || category?.title || "",
    image: override?.image || categoryArtwork[id],
    alt: override?.alt || "",
  };
}

export function describeBeliefCard(belief: Pick<typeof catalog.beliefs[number], "slug" | "title">, presentation?: BeliefsPresentation) {
  const override = presentation?.cards?.find(item => item.slug === belief.slug);
  return { title: override?.title || belief.title, summary: override?.summary || "" };
}
