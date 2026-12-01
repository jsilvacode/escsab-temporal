import { repositorySourceFiles } from "./github-source-index.mjs";
import { parse } from "parse5";
import { adventechPath, isPdf } from "./ingest-text.mjs";
import { validateImportUrl } from "./source-url.mjs";

const MAX_INDEX_BYTES = 2_000_000;
const MAX_DOCUMENT_BYTES = 24 * 1024 * 1024;
const MAX_CANDIDATES = 98;
const ignoredTags = new Set([
  "aside", "footer", "form", "iframe", "nav", "noscript", "object", "script", "style", "template",
]);
const extensionKinds = {
  html: "html", htm: "html", md: "markdown", markdown: "markdown", pdf: "pdf", txt: "text",
};
const dayNames = ["sabado", "domingo", "lunes", "martes", "miercoles", "jueves", "viernes"];
const safeQuery = new Set(["id", "lang", "language", "lesson", "leccion", "day", "dia", "chapter", "capitulo", "page", "quarter", "trimestre", "year"]);

function label(value) {
  return String(value ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 180);
}

function folded(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function requirePublicUrl(value, allowedHosts, base) {
  return validateImportUrl(new URL(value, base).href, allowedHosts);
}

function recordedUrl(url) {
  // Metadata can be published with the catalog. Keep only known public selectors.
  const result = new URL(url.href);
  for (const [key, value] of [...result.searchParams]) {
    if (!safeQuery.has(key) || !/^[a-z0-9_.-]{1,120}$/i.test(value)) result.searchParams.delete(key);
  }
  // URLSearchParams can change the encoding even when every parameter is retained.
  result.searchParams.sort();
  return result;
}

function repositoryDocument(url, allowedHosts) {
  if (url.hostname !== "github.com") return url;
  const match = /^\/([\w.-]+)\/([\w.-]+)\/blob\/([\w.-]+)\/(.+)$/.exec(url.pathname);
  if (!match) throw new Error("Para revisar texto de un repositorio de GitHub, pega el enlace directo al documento.");
  const [, owner, repo, ref, path] = match;
  return requirePublicUrl("https://raw.githubusercontent.com/" + [owner, repo, ref, path].join("/"), allowedHosts);
}

function fileName(url) {
  const value = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  try { return decodeURIComponent(value); }
  catch { return value; }
}

function kindFromUrl(url) {
  const suffix = /\.([a-z]+)$/i.exec(fileName(url))?.[1]?.toLowerCase();
  return Object.hasOwn(extensionKinds, suffix) ? extensionKinds[suffix] : undefined;
}

function nodeAttr(node, name) {
  return node.attrs?.find(item => item.name === name)?.value;
}

function blocked(node) {
  return ignoredTags.has(node.tagName) || nodeAttr(node, "hidden") !== undefined ||
    nodeAttr(node, "aria-hidden") === "true" || nodeAttr(node, "role") === "navigation";
}

function readLabel(node, depth = 0) {
  if (depth > 24 || blocked(node)) return "";
  if (node.nodeName === "#text") return node.value;
  return (node.childNodes ?? []).map(child => readLabel(child, depth + 1)).join(" ");
}

function* visibleElements(root) {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop();
    if (blocked(node)) continue;
    yield node;
    for (let index = (node.childNodes?.length ?? 0) - 1; index >= 0; index -= 1) pending.push(node.childNodes[index]);
  }
}

function pageDetails(text) {
  let heading;
  let title;
  let main;
  let body;
  const tree = parse(text, { scriptingEnabled: false });
  for (const node of visibleElements(tree)) {
    if (node.tagName === "title") title ??= label(readLabel(node));
    if (node.tagName === "h1") heading ??= label(readLabel(node));
    if (node.tagName === "main") main ??= node;
    if (node.tagName === "body") body ??= node;
  }
  return { content: main ?? body ?? tree, title: heading || title };
}

function destinationFor(url, title, quarter, scope = {}) {
  const names = folded(title + " " + fileName(url));
  const known = adventechPath(url);
  if (known && quarter) {
    const term = /\/src\/es\/(\d{4})-0([1-4])\//.exec(url.pathname);
    if (term && (Number(term[1]) !== quarter.year || Number(term[2]) !== quarter.quarterNumber)) return null;
  }
  const lessonNumbers = new Set([...names.matchAll(/\b(?:leccion|lesson|lec)[. _-]*(\d{1,2})\b/g)]
    .map(match => Number(match[1])));
  const foundDays = new Set(dayNames.filter(day => new RegExp("(?:^|[^a-z])" + day + "(?![a-z])").test(names)));
  const dates = new Set([...names.matchAll(/\b(\d{4})[._-](\d{2})[._-](\d{2})\b/g)].map(match => match.slice(1).join("-")));
  if (known) {
    lessonNumbers.add(known.suggestedLessonNumber);
    foundDays.add(known.suggestedDayId);
  }
  if (lessonNumbers.size > 1 || foundDays.size > 1 || dates.size > 1) return {};
  let [lessonNumber] = lessonNumbers;
  let [dayId] = foundDays;
  const [date] = dates;
  const lessons = quarter?.lessons ?? [];
  if (date && lessons.length) {
    const datedDays = lessons.flatMap(lesson => (lesson.days ?? []).flatMap(day => day.date === date ? [{ lesson, day }] : []));
    if (!datedDays.length) return null;
    if (datedDays.length === 1) {
      const { lesson, day } = datedDays[0];
      if (lessonNumber && lessonNumber !== lesson.number || dayId && dayId !== day.id) return {};
      lessonNumber = lesson.number;
      dayId = day.id;
    }
  }
  const lesson = lessonNumber === undefined ? lessons.find(item => item.id === scope.lessonId) :
    lessons.find(item => item.number === lessonNumber);
  if (lessonNumber && lessons.length && !lesson || scope.lessonId && lesson?.id !== scope.lessonId ||
      scope.dayId && dayId && dayId !== scope.dayId) return null;
  dayId ??= scope.dayId;
  return {
    ...(lesson && { lessonId: lesson.id }),
    ...(lesson && { lessonNumber: lesson.number }),
    ...(!lesson && /\b(?:intro|introduccion|introduction)\b/.test(names) && { target: "introduction" }),
    ...(dayId && lesson?.days?.some(day => day.id === dayId) && { dayId }),
  };
}

function editorialLink(type, url, title) {
  const kind = kindFromUrl(url);
  if (kind && kind !== "html") return kind;
  const words = folded(title + " " + url.pathname).replace(/[-_]/g, " ");
  const hints = type === "lesson" ? /\b(?:lecciones?|lessons?|sabado|domingo|lunes|martes|miercoles|jueves|viernes|introduccion)\b/
    : /\b(?:lecturas?|comentario|capitulo|complementario|maestros?|estudio|articulo|reading|chapter)\b/;
  if (hints.test(words) && (kind || !/\.[a-z0-9]{2,8}$/i.test(url.pathname))) return "html";
  if (url.hostname === "drive.google.com" && /^\/file\/d\/[\w-]+\//.test(url.pathname)) return "document";
}

function collectCandidates(page, source, base, allowedHosts, quarter) {
  const candidates = new Map();
  for (const node of visibleElements(page.content)) {
    if (node.tagName !== "a") continue;
    const href = nodeAttr(node, "href");
    if (!href || href.startsWith("#")) continue;
    let url;
    try {
      url = repositoryDocument(requirePublicUrl(href, allowedHosts, base), allowedHosts);
    } catch { continue; }
    const recorded = recordedUrl(url);
    if (recorded.href === recordedUrl(base).href || candidates.has(recorded.href)) continue;
    const title = label(readLabel(node)) || label(nodeAttr(node, "title")) || label(fileName(url)) || url.hostname;
    const kind = editorialLink(source.type, recorded, title);
    if (!kind) continue;
    const destination = destinationFor(recorded, title, quarter, source.scope);
    if (!destination) continue;
    candidates.set(recorded.href, { url: recorded.href, title, kind, ...destination });
    if (candidates.size === MAX_CANDIDATES) break;
  }
  return [...candidates.values()].sort((first, second) => first.url.localeCompare(second.url, "es"));
}

function documentKind(contentType, url, bytes, text) {
  const mime = contentType.split(";", 1)[0].trim().toLowerCase();
  if (isPdf(bytes)) return "pdf";
  const kind = kindFromUrl(url);
  if (kind === "pdf" || bytes.subarray(0, 4096).includes(0)) return undefined;
  const htmlDocument = /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|body|main|article)(?:\s|>)/i.test(text);
  if (mime === "text/html" || mime === "application/xhtml+xml" || htmlDocument) return "html";
  if (kind === "markdown" || mime === "text/markdown") return "markdown";
  if (kind === "text" || mime === "text/plain") return "text";
  if (kind === "html") return "html";
}

async function checksum(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return "sha256:" + Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

function pending(message) {
  return { state: "pending", candidates: [], warnings: [message] };
}

async function repositoryCandidates(target, source, hosts, download, quarter) {
  const { files, truncated } = await repositorySourceFiles(target, {
    allowedHosts: [...hosts], download, maxBytes: MAX_INDEX_BYTES,
  });
  const found = [];
  for (const file of files) {
    let url;
    try { url = requirePublicUrl(file.url, hosts); }
    catch { continue; }
    const title = label(fileName(url).replace(/\.(?:html?|pdf|md|markdown|txt)$/i, "").replace(/[_-]+/g, " "));
    const kind = editorialLink(source.type, url, file.path);
    const destination = kind && destinationFor(url, file.path, quarter, source.scope);
    if (destination) found.push({ url: url.href, title, kind, ...destination, ...(file.revision && { checksum: file.revision }) });
  }
  if (!found.length) return pending("El repositorio aún no ofrece archivos que coincidan con el alcance de esta fuente.");
  return { state: "ready", candidates: found.sort((a, b) => a.url.localeCompare(b.url, "es")).slice(0, MAX_CANDIDATES),
    warnings: truncated || found.length > MAX_CANDIDATES ? ["Selecciona una carpeta del trimestre si el repositorio contiene muchos documentos."] : [] };
}

async function documentCandidates(links, download, hosts) {
  const candidates = [];
  for (let offset = 0; offset < links.length; offset += 6) {
    const group = await Promise.all(links.slice(offset, offset + 6).map(async candidate => {
      if (candidate.kind === "document") return candidate;
      try {
        const response = await download(candidate.url, { allowedHosts: [...hosts], maxBytes: MAX_INDEX_BYTES, allowMissing: true });
        if (response.missing) return null;
        const url = requirePublicUrl(response.url?.href ?? response.url ?? candidate.url, hosts);
        if (!(response.bytes instanceof Uint8Array) || !response.bytes.length || response.bytes.length > MAX_INDEX_BYTES) return candidate;
        const bytes = response.bytes;
        const text = isPdf(bytes) ? "" : new TextDecoder().decode(bytes.subarray(0, 4096));
        const kind = documentKind(response.contentType ?? "", url, bytes, text);
        return kind ? { ...candidate, kind, checksum: await checksum(bytes) } : candidate;
      } catch {
        // Keep a known public link available for manual review when a server
        // disallows requests from the browser or returns a larger document.
        return candidate;
      }
    }));
    candidates.push(...group.filter(Boolean));
  }
  return candidates;
}

export async function discoverReviewSource(source, { allowedHosts = [], download, quarter } = {}) {
  if (!["lesson", "reading"].includes(source.type) || typeof download !== "function") {
    throw new Error("Configura una fuente de lecciones o lecturas para revisar.");
  }
  const hosts = new Set(allowedHosts);
  const input = requirePublicUrl(source.url, hosts);
  if (input.hostname === "github.com" && !input.pathname.includes("/blob/")) {
    return repositoryCandidates(input, source, hosts, download, quarter);
  }
  const target = repositoryDocument(input, hosts);
  const maxBytes = kindFromUrl(target) === "pdf" ? MAX_DOCUMENT_BYTES : MAX_INDEX_BYTES;
  const response = await download(target.href, { allowedHosts: [...hosts], maxBytes, allowMissing: true });
  if (response.missing) return pending("La fuente aún no está disponible.");
  const bytes = response.bytes;
  if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > maxBytes) return pending("No hay un documento dentro del tamaño admitido.");
  const base = requirePublicUrl(response.url?.href ?? response.url ?? target.href, hosts);
  const contentType = response.contentType ?? "";
  const encoding = /charset\s*=\s*["']?(?:latin1|iso-8859-1|windows-1252)/i.test(contentType) ? "windows-1252" : "utf-8";
  const text = isPdf(bytes) ? "" : new TextDecoder(encoding).decode(bytes);
  const kind = documentKind(contentType, base, bytes, text);
  if (!kind) return pending("La fuente todavía no contiene un documento reconocible.");
  let title;
  if (kind === "html") {
    const page = pageDetails(text);
    const links = collectCandidates(page, source, base, hosts, quarter);
    if (links.length) {
      const candidates = await documentCandidates(links, download, hosts);
      return candidates.length ? { state: "ready", candidates, warnings: [] }
        : pending("El índice señala archivos que todavía no están disponibles.");
    }
    title = page.title;
    const hasReading = [...visibleElements(page.content)].some(node => ["p", "article"].includes(node.tagName) && readLabel(node).trim());
    if (!hasReading || /^(?:indice|archivo|biblioteca|recursos|lecciones|lecturas)(?:\b|$)/.test(folded(title ?? ""))) {
      return pending("El índice todavía no ofrece documentos de este destino.");
    }
  } else if (kind === "markdown") {
    title = label(/^title:[ \t]*(.+)$/mi.exec(text)?.[1]?.replace(/^["']|["']$/g, "") ??
      /^#[ \t]+(.+)$/m.exec(text)?.[1]);
  }
  const recorded = recordedUrl(base);
  title ||= label(source.name) || label(fileName(recorded)) || recorded.hostname;
  const destination = destinationFor(recorded, title, quarter, source.scope);
  if (!destination) return pending("El documento no coincide con el destino de la fuente.");
  const candidate = { url: recorded.href, title, kind, ...destination, checksum: await checksum(bytes) };
  return { state: "ready", candidates: [candidate], warnings: [] };
}
