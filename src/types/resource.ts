export type ResourceType =
  | "pdf"
  | "ppt"
  | "audio"
  | "video"
  | "article"
  | "commentary"
  | "guide"
  | "attachment";

export type ResourceRole =
  | "general-reading"
  | "general-attachment"
  | "friday-reading"
  | "teacher-reading"
  | "complementary-book-reading"
  | "weekly-presentation"
  | "weekly-attachment"
  | "daily-audio";

export type ResourceSource =
  | {
      kind: "url";
      url: string;
      allowedContentTypes?: string[];
      maxBytes?: number;
      etag?: string;
      lastModified?: string;
      provider?: string;
      providerUrl?: string;
      credit?: string;
      currentChecksum?: string;
      editorSelected?: boolean;
    }
  | {
      kind: "manual";
      inboxPath?: string;
      lastImportedChecksum?: string;
      maxBytes?: number;
      provider?: string;
      providerUrl?: string;
      credit?: string;
    };

export type ResourcePlacement =
  | { surface: "library" }
  | { surface: "study"; lessonNumber?: number; dayId?: string; widgetId?: string };

export type Resource = {
  id: string;
  type: ResourceType;
  title: string;
  description?: string;
  url: string;
  duration?: string;
  placements?: ResourcePlacement[];
  collection?: string;
  collectionId?: string;
  fileSize?: string;
  thumbnail?: string;
  thumbnailAlt?: string;
  external?: boolean;
  role: ResourceRole;
  lessonNumber?: number;
  dayId?: string;
  storage: "local" | "external";
  checksum?: string;
  sizeBytes?: number;
  originalName?: string;
  source: ResourceSource;
  translation?: {
    sourceLanguage: "en";
    targetLanguage: "es";
    method: "manual" | "assisted-translation";
    sourceChecksum: string;
    detectedSourceChecksum?: string;
    producer?: string;
    model?: string;
    workflowVersion?: string;
    rendererVersion?: string;
    reviewStatus: "reviewed-existing" | "pending-review" | "reviewed" | "source-changed";
    generatedAt?: string;
  };
};

export type AudioDiscoveryConfig = {
  urlTemplate: string;
  lessonStart: number;
  lessonEnd: number;
  dayTokens: Record<string, string>;
  allowedContentTypes: string[];
  maxBytes: number;
};

export type PresentationDiscoveryConfig = {
  indexUrl: string;
  fileNamePattern: string;
  year: number;
  quarter: number;
  lessonStart: number;
  lessonEnd: number;
  localUrlTemplate: string;
  allowedContentTypes: string[];
  maxBytes: number;
  indexMaxBytes: number;
  provider: string;
  providerUrl: string;
};

export type TeacherReadingDiscoveryConfig = {
  sourceUrlTemplate: string;
  sourceQuarter: string;
  lessonStart: number;
  lessonEnd: number;
  localUrlTemplate: string;
  allowedContentTypes: string[];
  maxBytes: number;
  maxOutputBytes: number;
  provider: string;
  providerUrl: string;
  credit: string;
  reviewRequired: boolean;
};

export type ReviewSourceScope = { lessonId?: string; dayId?: string };
export type ReviewSource = {
  id: string;
  name: string;
  type: "lesson" | "reading";
  url: string;
  mode: "manual" | "automatic";
  enabled: boolean;
  scope: ReviewSourceScope;
  extraHosts?: string[];
};
export type ReviewSourceCandidate = {
  url: string;
  title: string;
  kind: "html" | "markdown" | "text" | "pdf" | "document";
  lessonNumber?: number;
  lessonId?: string;
  dayId?: string;
  target?: "introduction";
  checksum?: string;
};
export type ReviewSourceResult = {
  state: "ready" | "pending";
  candidates: ReviewSourceCandidate[];
  warnings: string[];
  lastCheckedAt: string;
  sourceSignature: string;
};

export type ResourceAutomationConfig = {
  schemaVersion: number;
  reviewSources?: ReviewSource[];
  reviewSourceResults?: Record<string, ReviewSourceResult>;
  sourceIndexes?: Partial<Record<"audio" | "ppt", { url: string; mode?: "automatic" | "manual"; extraHosts?: string[] }>>;
  manifestPath: string;
  allowedSourceHosts: string[];
  maxDownloadBytes: number;
  canonicalLayout?: {
    roleTemplates: Partial<Record<ResourceRole, string>>;
    legacySearchRoots: string[];
  };
  manualInbox?: {
    path: string;
    descriptorSuffix: string;
    requireDescriptorForNew: boolean;
  };
  audioDiscovery?: AudioDiscoveryConfig;
  presentationDiscovery?: PresentationDiscoveryConfig;
  teacherReadingDiscovery?: TeacherReadingDiscoveryConfig;
  complementaryBookDiscovery?: {
    indexUrl: string;
    title: string;
    credit: string;
  };
};

export type AudioResource = {
  title: string;
  url: string;
  duration?: string;
  narrator?: string;
};
