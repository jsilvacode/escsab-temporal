import type { AudioResource, Resource, ResourceAutomationConfig } from "./resource";
import type { BibleRefContent, BibleReference } from "./bible";

export type ContentBlock =
  | { type: "heading"; level: 2 | 3 | 4; text: string }
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string; reference?: BibleReference }
  | { type: "bible-reference"; reference: BibleReference }
  | {
      type: "callout";
      variant: "verse" | "note" | "question";
      text: string;
      reference?: BibleReference;
    }
  | { type: "question"; text: string }
  | { type: "image"; src: string; alt: string };

export type LessonDay = {
  id: string;
  dayName:
    | "Sábado"
    | "Domingo"
    | "Lunes"
    | "Martes"
    | "Miércoles"
    | "Jueves"
    | "Viernes";
  date?: string;
  title: string;
  subtitle?: string;
  image?: string;
  imageAlt?: string;
  imageAsset?: ManagedEditorialImage;
  audio?: AudioResource;
  keyVerse?: BibleRefContent;
  studyReferences?: BibleReference[];
  contentMarkdown?: string;
  readingImages?: ReadingImage[];
  fridayReadingAnchor?: string;
  contentBlocks?: ContentBlock[];
  resources?: Resource[];
};

export type Lesson = {
  id: string;
  number: number;
  title: string;
  subtitle?: string;
  dateRange: string;
  startDate?: string;
  endDate?: string;
  summary?: string;
  image?: string;
  imageAlt?: string;
  imageAsset?: ManagedEditorialImage;
  keyVerse?: BibleRefContent;
  days: LessonDay[];
  resources?: Resource[];
  egwNotes?: string;
};

export type LibraryCollection = { id: string; name: string; visible: boolean };

export type Quarter = {
  libraryCollections?: LibraryCollection[];
  id: string;
  title: string;
  subtitle?: string;
  dateRange: string;
  year: number;
  quarterNumber: 1 | 2 | 3 | 4;
  description: string;
  coverImage?: string;
  coverImageAlt?: string;
  coverPosition?: "top" | "center" | "bottom";
  coverImageAsset?: ManagedEditorialImage;
  introduction?: {
    subtitle?: string;
    author?: string;
    authorBio?: string;
    imageAlt?: string;
    image?: string;
    imageAsset?: ManagedEditorialImage;
    readingImages?: ReadingImage[];
    videoUrl?: string;
    videoCaption?: string;
    studyReferences?: BibleReference[];
    contentSource?: {
      kind: string;
      sha256?: string;
      file?: string;
      url?: string;
      location?: string;
      language?: string;
      reviewStatus?: string;
    };
  };
  keyVerse?: BibleRefContent;
  lessons: Lesson[];
  resources?: Resource[];
  reavivados?: { date: string; reading: string; bookId?: number; chapter?: number }[];
  resourceAutomation?: ResourceAutomationConfig;
};

export type ManagedEditorialImage = {
  url: string;
  sha256: string;
  sizeBytes: number;
  kind: "image";
  name: string;
  cmsManaged: true;
  storage: "local";
};

export type ReadingImage = {
  id: string;
  name: string;
  asset?: ManagedEditorialImage;
};
