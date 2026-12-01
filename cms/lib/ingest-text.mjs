import { readingImageIds } from "../../src/lib/readingImages.mjs";
import { parse, parseFragment } from "parse5";
import { findBibleReferenceMatches } from "../../src/lib/bibleReferenceParser.ts";
import { extensionOf, originalName } from "./file-names.mjs";

const utf8 = new TextDecoder();
const encoder = new TextEncoder();

export function isPdf(bytes) {
  return /^%PDF-[12]\.\d/.test(utf8.decode(bytes.subarray(0, 12)));
}

export function cleanPage(raw) {
  // PDF text extractors often wrap prose at the end of each printed line.
  // Keep paragraph breaks and the original page association.
  return raw
    .replace(/[\u0000\u00ad]/g, "")
    .replace(/\r\n?/g, "\n")
    .split(/\n(?:[\t ]*\n)+/)
    .map(paragraph => paragraph.split("\n").map(line => line.trim()).filter(Boolean).join(" "))
    .filter(Boolean)
    .join("\n\n");
}

export const MAX_IMPORT_BYTES = 24 * 1024 * 1024;
const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_FRAGMENT_SIZE = 48_000;
const MAX_RESULT_SIZE = 500_000;
const MAX_FRAGMENTS = 180;
const MAX_READING_IMAGES = 40;
export const KINDS = new Set(["auto", "pdf", "html", "markdown", "text", "url", "adventech"]);
const ADVENTECH_HOST = "raw.githubusercontent.com";
const ADVENTECH_PREFIX = "https://" + ADVENTECH_HOST + "/Adventech/sabbath-school-lessons/stage/src/es";
const DAYS = ["sabado", "domingo", "lunes", "martes", "miercoles", "jueves", "viernes"];
const DAY_NAMES = new Map([
  ["sabado", "sabado"], ["saturday", "sabado"], ["domingo", "domingo"], ["sunday", "domingo"],
  ["lunes", "lunes"], ["monday", "lunes"], ["martes", "martes"], ["tuesday", "martes"],
  ["miercoles", "miercoles"], ["wednesday", "miercoles"], ["jueves", "jueves"], ["thursday", "jueves"],
  ["viernes", "viernes"], ["friday", "viernes"],
]);
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre",
  "octubre", "noviembre", "diciembre"];
const DROP_TAGS = new Set([
  "script", "style", "head", "template", "iframe", "object", "embed", "svg", "math", "canvas",
  "noscript", "form", "button", "input", "select", "textarea", "nav", "footer", "aside", "dialog",
]);
const BLOCK_TAGS = new Set([
  "article", "section", "header", "p", "main", "div", "address", "figure", "figcaption",
  "ul", "ol", "dl", "dt", "dd", "pre", "table", "tr",
]);

function normalizedWord(value) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function cleanText(value) {
  return value.replace(/^\ufeff/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function normalizedDate(value) {
  const text = normalizedWord(value);
  const iso = /(?:^|\D)(\d{4})-(\d{2})-(\d{2})(?=\D|$)/.exec(text);
  const numeric = /(?:^|\D)(\d{1,2})\/(\d{1,2})\/(\d{4})(?=\D|$)/.exec(text);
  const words = /(?:^|\D)(\d{1,2}) de ([a-z]+) (?:de(?:l)? )?(\d{4})(?=\D|$)/.exec(text);
  let parts;
  if (iso) parts = iso.slice(1, 4);
  else if (numeric) parts = [numeric[3], numeric[2], numeric[1]];
  else if (words && MONTHS.includes(words[2])) parts = [words[3], MONTHS.indexOf(words[2]) + 1, words[1]];
  if (!parts) return undefined;
  const [year, month, day] = parts.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1900 || year > 2200 || date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return date.toISOString().slice(0, 10);
}

function printedDayDate(value) {
  if (!textDayHeader(value)) return {};
  const normalized = normalizedDate(value.replace(/(\d)[.º°]+(?=\s+de)/gi, "$1"));
  const words = /(?:^|\s)(\d{1,2})[.º°]*(?:\s+de)?\s+([a-z]+)\b/.exec(normalizedWord(value));
  if (normalized) {
    return { suggestedDate: normalized, sourceDateLabel: value.trim().slice(0, 190) };
  }
  if (!words || !MONTHS.includes(words[2]) || Number(words[1]) < 1 || Number(words[1]) > 31) return {};
  return {
    suggestedMonthDay: String(MONTHS.indexOf(words[2]) + 1).padStart(2, "0") + "-" + words[1].padStart(2, "0"),
    sourceDateLabel: value.trim().slice(0, 190),
  };
}

function marker(value) {
  if (value.length > 170) return {};
  const label = normalizedWord(value).trim();
  const lesson = /^(?:leccion|lesson)\s+(?:n(?:[o.º]|umero)*\s*)?([0-9]{1,2})(?=\D|$)/.exec(label);
  const day = /^(?:(?:leccion|lesson)\s+\d{1,2}\s*[|:—–-]?\s*)?(?:dia\s+([1-7])\s*[|:—–-]?\s*)?([a-z]+)(?=\b)/.exec(label);
  const namedDay = day && DAY_NAMES.get(day[2]);
  const ordinalDay = /^(?:dia\s+)([1-7])\b/.exec(label);
  const suggestedDayId = namedDay ?? (ordinalDay ? DAYS[Number(ordinalDay[1]) - 1] : undefined);
  const number = Number(lesson?.[1]);
  return {
    ...(number >= 1 && number <= 14 && { suggestedLessonNumber: number }),
    ...(suggestedDayId && { suggestedDayId }),
    ...((suggestedDayId || lesson) && { suggestedDate: normalizedDate(value) }),
    ...(suggestedDayId && printedDayDate(value)),
  };
}

export function lessonIndexLinks(bytes, base) {
  if (bytes.byteLength > 2_000_000) throw new Error("El índice de lecciones es demasiado grande.");
  const pending = [parse(utf8.decode(bytes), { scriptingEnabled: false })];
  const links = new Map();
  while (pending.length && links.size < 98) {
    const node = pending.pop();
    if (DROP_TAGS.has(node.tagName) || hidden(node)) continue;
    for (const child of (node.childNodes ?? []).slice().reverse()) pending.push(child);
    if (node.tagName !== "a") continue;
    const href = node.attrs?.find(item => item.name === "href")?.value;
    if (!href) continue;
    let url, filename;
    try {
      url = new URL(href, base);
      filename = decodeURIComponent(url.pathname.split("/").at(-1));
    } catch { continue; }
    if (url.protocol !== "https:" || url.origin !== base.origin || url.username || url.password) continue;
    url.hash = "";
    if (url.href === base.href || links.has(url.href)) continue;
    const label = htmlNodeToText(node, false).trim().slice(0, 170);
    const words = normalizedWord(label + " " + filename).replace(/[-_]+/g, " ");
    const lesson = /\b(?:leccion|lesson|lec)\s+(\d{1,2})(?=\D|$)/.exec(words);
    const day = new RegExp("\\b(" + DAYS.join("|") + ")\\b").exec(words);
    const date = normalizedDate(label + " " + filename);
    if (!/\.(?:pdf|html?|md|markdown)$/i.test(filename) && !lesson && !day && !date) continue;
    links.set(url.href, { url: url.href, name: label || filename, hint: {
      ...(lesson && { suggestedLessonNumber: Number(lesson[1]) }), ...(day && { suggestedDayId: day[1] }),
      ...(date && { suggestedDate: date }),
    } });
  }
  return [...links.values()];
}

function frontmatter(markdown) {
  const match = /^---[ \t]*\n([\s\S]{0,12000}?)^---[ \t]*(?:\n|$)/m.exec(markdown);
  if (!match || match.index !== 0) return { markdown, metadata: {} };
  const metadata = {};
  for (const line of match[1].split("\n")) {
    const field = /^(title|date|lesson|day):[ \t]*(.*?)\s*$/.exec(line);
    if (field) metadata[field[1]] = field[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return { markdown: markdown.slice(match[0].length), metadata };
}

function hidden(node) {
  return node.attrs?.some(({ name, value }) => name === "hidden" || name === "inert" ||
    (name === "aria-hidden" && value === "true") ||
    (name === "role" && ["navigation", "banner", "contentinfo", "complementary"].includes(value)));
}

function findTag(root, name) {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop();
    if (hidden(node) || DROP_TAGS.has(node.tagName)) continue;
    if (node.tagName === name) return node;
    for (let i = (node.childNodes?.length ?? 0) - 1; i >= 0; i -= 1) pending.push(node.childNodes[i]);
  }
}

function plainNodeText(node, depth = 0) {
  if (depth > 180 || hidden(node) || DROP_TAGS.has(node.tagName)) return "";
  if (node.nodeName === "#text") return node.value.replace(/\s+/g, " ");
  return (node.childNodes ?? []).map(child => plainNodeText(child, depth + 1)).join("");
}

function editorialAddress(value, base) {
  if (!value || value.startsWith("#")) return;
  try {
    const url = new URL(value, base);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port && /^[a-z0-9.-]+\.[a-z]+$/i.test(url.hostname)) {
      return url.href.replaceAll("(", "%28").replaceAll(")", "%29");
    }
  } catch { /* A relative URL in a detached file has no source address. */ }
}

function linkLabel(text) {
  return text.trim().replace(/[\[\]]/g, "").replace(/\s+/g, " ").slice(0, 500);
}

function readingImageAddress(raw, media) {
  const src = raw?.trim();
  const address = editorialAddress(src, media?.origin);
  if (address || !src || !media?.captureImage) return address;
  if (media.images.length >= MAX_READING_IMAGES) {
    media.ignoredImages = true;
    return undefined;
  }
  const embedded = /^data:image\/(png|jpe?g|gif|webp);base64,([\s\S]+)$/i.exec(src);
  let name;
  if (embedded) {
    const extension = embedded[1].toLowerCase().replace("jpeg", "jpg");
    name = "imagen-incrustada-" + (media.images.length + 1) + "." + extension;
  } else if (!/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(src)) {
    const path = src.split(/[?#]/)[0];
    let decoded = path;
    try { decoded = decodeURIComponent(path); } catch { /* Use the visible filename. */ }
    name = originalName(decoded, "");
  }
  if (!name || !/\.(?:png|jpe?g|gif|webp)$/i.test(name)) return undefined;
  const id = "imagen-" + (media.images.length + 1);
  media.images.push({ id, name, ...(embedded && { base64: embedded[2] }) });
  return "cms-imagen:" + id;
}

async function attachReadingImages(fragments, media) {
  const used = new Set(fragments.flatMap(fragment => [...readingImageIds(fragment.text)]));
  const images = new Map();
  for (const image of media.images) {
    if (!used.has(image.id)) continue;
    const { id, name } = image;
    const result = await media.captureImage(image);
    images.set(id, { id, name, ...result });
  }
  for (const fragment of fragments) {
    const entries = [...readingImageIds(fragment.text)].map(id => images.get(id)).filter(Boolean);
    if (entries.length) fragment.readingImages = entries;
  }
}

function htmlTableToMarkdown(table, depth, skipNodes, media) {
  const rows = [];
  function visit(node) {
    if (node !== table && node.tagName === "table" || hidden(node)) return;
    if (node.tagName === "tr") {
      const cells = (node.childNodes ?? []).filter(cell => ["td", "th"].includes(cell.tagName));
      if (cells.length) rows.push(cells.map(cell =>
        htmlNodeToText(cell, false, depth + 1, skipNodes, media).trim().replace(/\s+/g, " ").replaceAll("|", "\\|")));
      return;
    }
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(table);
  const columns = Math.max(0, ...rows.map(row => row.length));
  if (!columns) return "";
  const format = row => "| " + Array.from({ length: columns }, (_, index) => row[index] ?? "").join(" | ") + " |";
  return "\n\n" + [format(rows[0]), format(Array(columns).fill("---")), ...rows.slice(1).map(format)].join("\n") + "\n\n";
}

function htmlNodeToText(node, preserveLines, depth = 0, skipNodes = new Set(), media) {
  if (skipNodes.has(node) || depth > 180 || hidden(node) || DROP_TAGS.has(node.tagName)) return "";
  if (node.nodeName === "#text") {
    return preserveLines ? node.value : node.value.replace(/\s+/g, " ");
  }
  const tag = node.tagName ?? "";
  if (node.attrs?.some(item => item.name === "class" && item.value.split(/\s+/).includes("blank-line"))) return "____";
  if (tag === "table") return htmlTableToMarkdown(node, depth, skipNodes, media);
  if (tag === "br") return "\n";
  if (tag === "hr") return "\n\n";
  if (tag === "img") {
    const attrs = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
    const address = readingImageAddress(attrs.src, media);
    const alt = linkLabel(attrs.alt ?? "");
    return address ? "![" + alt + "](" + address + ")" : alt;
  }
  const content = (node.childNodes ?? []).map(child => htmlNodeToText(child, preserveLines, depth + 1, skipNodes, media)).join("");
  if (tag === "a" && content.trim() && !findBibleReferenceMatches(content).length && !content.startsWith("![")) {
    const address = editorialAddress(node.attrs?.find(({ name }) => name === "href")?.value, media?.origin);
    if (address) return "[" + linkLabel(content) + "](" + address + ")";
  }
  if (tag === "strong" || tag === "b") return content.trim() ? "**" + content.trim() + "**" : content;
  if (tag === "em" || tag === "i") return content.trim() ? "*" + content.trim() + "*" : content;
  if (/^h[1-6]$/.test(tag)) {
    return "\n\n" + "#".repeat(Number(tag[1])) + " " + content.trim().replace(/\s+/g, " ") + "\n\n";
  }
  if (tag === "li") {
    const siblings = node.parentNode?.childNodes?.filter(child => child.tagName === "li") ?? [];
    const prefix = node.parentNode?.tagName === "ol" ? (siblings.indexOf(node) + 1) + ". " : "- ";
    return "\n" + prefix + content.trim() + "\n";
  }
  if (tag === "td" || tag === "th") return " " + content.trim() + " ";
  if (tag === "blockquote") {
    return "\n\n" + content.trim().split("\n").filter(Boolean).map(line => "> " + line).join("\n") + "\n\n";
  }
  return BLOCK_TAGS.has(tag) ? "\n\n" + content.trim() + "\n\n" : content;
}

function tidyMarkdown(value) {
  return value.replace(/\n[ \t]+\n/g, "\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

function htmlDocument(text) {
  const document = parse(text, { scriptingEnabled: false });
  const source = findTag(document, "main") ?? findTag(document, "body") ?? document;
  const root = document.childNodes?.find(node => node.tagName === "html");
  const head = root?.childNodes.find(node => node.tagName === "head");
  const title = head?.childNodes.find(node => node.tagName === "title");
  const heading = findTag(source, "h1");
  return {
    document, source,
    documentTitle: title ? plainNodeText(title).trim() : "",
    headingTitle: heading ? plainNodeText(heading).trim() : "",
  };
}

function htmlToMarkdown(text, media) {
  const { source } = htmlDocument(text);
  return tidyMarkdown(htmlNodeToText(source, false, 0, new Set(), media));
}

function sanitizeMarkdownText(markdown, media) {
  // HTML in Markdown contributes visible text only. The CMS never renders it as a page.
  if (/<\/?[a-z][^>]*>/i.test(markdown)) {
    return htmlNodeToText(parseFragment(markdown, { scriptingEnabled: false }), true, 0, new Set(), media).trim();
  }
  return markdown;
}

function textDayHeader(value) {
  const text = value.trim().replace(/\s+/g, " ");
  const match = /^(?:(?:lecci[oó]n|lesson)\s+\d{1,2}\s*[|:—–-]?\s*)?(?:d[ií]a\s+([1-7])\s*[|:—–-]?\s*)?(s[aá]bado|domingo|lunes|martes|mi[eé]rcoles|jueves|viernes|saturday|sunday|monday|tuesday|wednesday|thursday|friday)\b(.*)$/i.exec(text);
  if (!match) {
    const ordinal = /^(?:d[ií]a)\s+([1-7])\b(.*)$/i.exec(text);
    if (!ordinal) return null;
    return { dayId: DAYS[Number(ordinal[1]) - 1], title: "" };
  }
  const dayId = DAY_NAMES.get(normalizedWord(match[2]));
  const suffix = match[3].trim();
  if (!dayId) return null;
  const titled = /^(?:[:|—–-]\s*)(.+)$/.exec(suffix);
  if (titled) return { dayId, title: titled[1].trim() };
  const date = new RegExp("^(?:[0-9]{1,2}(?:[.º°])?(?:\\s+de)?\\s+(?:" + MONTHS.join("|") + ")(?:\\s+de\\s+[0-9]{4})?)(.*)$", "i").exec(normalizedWord(suffix));
  const trailing = date?.[1]?.trim();
  const titledAfterDate = trailing && /^(?:[:|—–-]\s*)(.+)$/.exec(trailing);
  return { dayId, title: titledAfterDate?.[1]?.trim() ?? "" };
}

function elementText(node) {
  return plainNodeText(node).replace(/\s+/g, " ").trim();
}

function cardElements(root) {
  const candidates = [];
  function visit(node) {
    if (hidden(node) || DROP_TAGS.has(node.tagName)) return;
    const attributes = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value]));
    const classes = (attributes.class ?? "").toLowerCase().split(/\s+/);
    const roleCard = ["article", "section", "div"].includes(node.tagName) && classes.includes("card");
    const daySection = ["article", "section", "div"].includes(node.tagName) &&
      (Object.keys(attributes).some(name => /^data-day$/i.test(name)) || classes.some(name => /^(?:lesson-)?day(?:-card|-section)?$/.test(name)));
    if (roleCard || daySection) {
      candidates.push(node);
      return;
    }
    for (const child of node.childNodes ?? []) visit(child);
  }
  visit(root);
  const articles = candidates.filter(node => node.tagName === "article");
  const preferred = articles.length ? articles : candidates;
  return preferred.filter(node => {
    const classes = Object.fromEntries((node.attrs ?? []).map(({ name, value }) => [name, value])).class ?? "";
    const heading = ["h1", "h2", "h3"].map(name => findTag(node, name)).find(Boolean);
    const headingText = normalizedWord(heading ? elementText(heading) : "");
    return !/(?:credits?|creditos?|copyright|table.of.contents|indice)/i.test(classes) &&
      !/^(?:contenido|indice|tabla de contenido|tabla de contenidos)$/.test(headingText);
  });
}

function dayInformation(card) {
  const attributes = Object.fromEntries((card.attrs ?? []).map(({ name, value }) => [name.toLowerCase(), value]));
  const dataDay = attributes["data-day"];
  const attrDay = dataDay && marker(dataDay);
  const whole = elementText(card);
  const textMarker = textDayHeader(whole.slice(0, 190));
  const info = textMarker ?? (attrDay?.suggestedDayId ? { dayId: attrDay.suggestedDayId, title: "" } : null);
  const headingNodes = [];
  function collect(node) {
    if (hidden(node) || DROP_TAGS.has(node.tagName)) return;
    if (/^h[1-6]$/.test(node.tagName ?? "")) headingNodes.push(node);
    for (const child of node.childNodes ?? []) collect(child);
  }
  collect(card);
  const dateNode = (card.childNodes ?? []).find(child => {
    const label = elementText(child);
    return label.length <= 220 && Boolean(textDayHeader(label));
  });
  let titleNode;
  let title = info?.title ?? "";
  for (const heading of headingNodes) {
    const label = elementText(heading);
    const labelInfo = textDayHeader(label);
    if (labelInfo) {
      if (!title && labelInfo.title) title = labelInfo.title;
      if (!dateNode && !titleNode) titleNode = heading;
      continue;
    }
    if (/^para memorizar\s*:?$/i.test(normalizedWord(label))) continue;
    if (!titleNode) {
      titleNode = heading;
      if (!title) title = label;
    }
    break;
  }
  const printedDate = dateNode ? printedDayDate(elementText(dateNode)) : {};
  return { dayId: info?.dayId, dateNode, titleNode, title: title.slice(0, 170), printedDate };
}

function orderedCardDays(information) {
  if (information.length !== 7) return information.map(item => item.dayId);
  const explicit = information.map(item => item.dayId);
  const knownIndexes = explicit.flatMap((day, index) => day ? [{ index, day: DAYS.indexOf(day) }] : []);
  if (knownIndexes.some(({ day }) => day < 0) || knownIndexes.some((item, index) => index > 0 && item.day <= knownIndexes[index - 1].day)) {
    return explicit;
  }
  const missing = DAYS.filter(day => !explicit.includes(day));
  let cursor = 0;
  return information.map((item, index) => {
    if (item.dayId) return item.dayId;
    while (cursor < missing.length && knownIndexes.some(known => known.day === DAYS.indexOf(missing[cursor]) && known.index < index)) cursor++;
    return missing[cursor++] ?? DAYS[index];
  });
}

function introductionDocument(name, title, lesson) {
  if (lesson?.suggestedLessonNumber) return false;
  const source = normalizedWord(String(name).split(/[\\/]/).at(-1) + " " + title);
  return /(?:^|[^a-z])(?:intro|introduccion|introduction)(?:$|[^a-z])/.test(source);
}

function lessonTitleFrom(title, lessonNumber) {
  let value = title.trim();
  if (lessonNumber) value = value.replace(new RegExp("^(?:lecci[oó]n|lesson)\\s+(?:n(?:[o.º]|umero)*\\s*)?" + lessonNumber + "\\s*[:|·—–-]?\\s*", "i"), "");
  return value.replace(/\s*(?:[|—–-])\s*(?:para el|semana del)\b.*$/i, "").trim().slice(0, 180);
}

function structuredHtml(text, name, context, media) {
  const parsed = htmlDocument(text);
  const title = parsed.headingTitle || parsed.documentTitle;
  const documentContext = { ...context, ...marker(parsed.documentTitle), ...marker(parsed.headingTitle) };
  const intro = introductionDocument(name, parsed.documentTitle + " " + parsed.headingTitle, documentContext);
  const cards = cardElements(parsed.source);
  if (intro) {
    const article = cards.find(node => node.tagName === "article") ??
      (cards.length === 1 ? cards[0] : findTag(parsed.source, "article"));
    if (article) {
      const info = dayInformation(article);
      const labelNode = (article.childNodes ?? []).find(node => normalizedWord(elementText(node)) === "introduccion");
      const authorBox = (article.childNodes ?? []).find(node =>
        node.attrs?.some(attr => attr.name === "class" && attr.value.split(/\s+/).includes("author-box")));
      const authorName = authorBox && findTag(authorBox, "strong");
      const author = authorName ? elementText(authorName).slice(0, 120) : undefined;
      const bio = authorBox ? elementText(authorBox).slice(0, 5000) : undefined;
      const skip = new Set([info.dateNode, info.titleNode, labelNode, authorBox].filter(Boolean));
      const body = tidyMarkdown((article.childNodes ?? []).map(node => htmlNodeToText(node, false, 0, skip, media)).join(""));
      return {
        context: documentContext,
        introduction: true,
        lessonTitle: title,
        fragments: [{ location: "Documento · Introducción del trimestre", title: info.title || "Introducción",
          text: body, suggestedContentType: "quarter-introduction",
          ...(author && { suggestedAuthor: author }), ...(bio && { suggestedAuthorBio: bio }) }],
      };
    }
  }
  if (cards.length >= 5) {
    const information = cards.map(dayInformation);
    const identifiedDays = new Set(information.map(item => item.dayId).filter(Boolean));
    if (identifiedDays.size >= 2 || cards.length === 7 || documentContext.suggestedLessonNumber && cards.length >= 5) {
      const dayIds = orderedCardDays(information);
      const lessonNumber = documentContext.suggestedLessonNumber;
      const lessonTitle = lessonTitleFrom(title, lessonNumber);
      const fragments = cards.map((card, index) => {
        const info = information[index];
        const skip = new Set([info.dateNode, info.titleNode].filter(Boolean));
        const body = tidyMarkdown((card.childNodes ?? []).map(node => htmlNodeToText(node, false, 0, skip, media)).join(""));
        const dayId = dayIds[index];
        const dayName = dayId ? dayId[0].toUpperCase() + dayId.slice(1) : "Día " + (index + 1);
        return {
          location: "Documento · " + dayName,
          title: info.title || (dayId === "sabado" && lessonTitle ? "Sábado: " + lessonTitle : dayName),
          text: body,
          ...(dayId && { suggestedDayId: dayId }),
          ...info.printedDate,
          ...(lessonNumber && { suggestedLessonNumber: lessonNumber }),
          ...(index === 0 && lessonTitle && { suggestedLessonTitle: lessonTitle }),
        };
      });
      const completeDays = new Set(dayIds.filter(Boolean));
      return {
        context: documentContext,
        lesson: true, lessonNumber, lessonTitle, fragments,
        warnings: cards.length === 7 && completeDays.size === 7 ? [] : [
          "Se detectaron " + completeDays.size + " de 7 días" + (cards.length === 7 ? ". Revisa las secciones sin día reconocido." : " en " + cards.length + " secciones. Una lección completa debe tener siete."),
        ],
      };
    }
  }
  return { context: documentContext, introduction: false, lesson: false, fragments: null, documentTitle: title };
}

function sectionize(value, context, { location, pdf = false, plaintext = false, single = false }) {
  const parts = [];
  let lines = [];
  let title;
  let fence;
  function save() {
    const text = pdf ? cleanPage(lines.join("\n")) : lines.join("\n").trim();
    if (text) {
      const partLocation = title ? location + " · " + title : location;
      parts.push({ location: partLocation, text, ...(title && { title }), ...context });
    }
    lines = [];
  }

  for (const line of value.split("\n")) {
    const fenceMatch = /^\s*(\x60{3,}|~{3,})/.exec(line);
    if (!pdf && fenceMatch) {
      if (!fence) fence = fenceMatch[1];
      else if (fence[0] === fenceMatch[1][0] && fenceMatch[1].length >= fence.length) fence = undefined;
    }
    const heading = !fence && /^(#{1,6})[ \t]+(.+?)(?:\s+#+)?\s*$/.exec(line.trim());
    const label = heading?.[2] ?? ((pdf || plaintext) ? line.trim() : "");
    const found = label ? marker(label) : {};
    const newSection = !single && (found.suggestedLessonNumber || found.suggestedDayId);
    if (newSection) {
      save();
      if (found.suggestedLessonNumber && found.suggestedLessonNumber !== context.suggestedLessonNumber) {
        delete context.suggestedDayId;
        delete context.suggestedDate;
      }
      if (found.suggestedDayId || !context.suggestedDayId) {
        delete context.suggestedMonthDay;
        delete context.sourceDateLabel;
      }
      Object.assign(context, found);
      title = label;
    } else if (heading && !title && heading[1] === "#" && !lines.some(text => text.trim())) {
      title = label.slice(0, 170);
    } else {
      const text = !pdf && heading ? (heading[1].length <= 3 ? "### " : "#### ") + heading[2] : line;
      lines.push(text);
    }
  }
  save();
  return parts;
}

export function detectType(name, bytes, requested, contentType) {
  const extension = extensionOf(name).toLowerCase();
  const mime = contentType.split(";", 1)[0].trim().toLowerCase();
  const prefix = utf8.decode(bytes.subarray(0, 4096));
  const htmlDocument = /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html|head|body)(?:\s|>)/i.test(prefix);
  const inlineHtml = /<(?:main|article|section|div|h[1-6]|p)(?:\s|>)/i.test(prefix);
  const detected = isPdf(bytes) ? "pdf"
    : /\.html?$/.test(extension) || ["text/html", "application/xhtml+xml"].includes(mime) || htmlDocument ? "html"
    : [".md", ".markdown"].includes(extension) || mime === "text/markdown" || requested === "adventech" ? "markdown"
    : inlineHtml ? "html" : "text";
  if (requested === "pdf" && detected !== "pdf" || requested !== "pdf" && detected === "pdf" &&
      !["auto", "url"].includes(requested)) {
    throw new Error("El formato seleccionado no coincide con el archivo.");
  }
  if (requested === "adventech") {
    if (detected !== "markdown") throw new Error("La URL de Adventech no devolvió un texto Markdown.");
    return detected;
  }
  if (["html", "markdown", "text"].includes(requested)) return requested;
  return detected;
}

function decodeText(bytes, contentType, maxBytes) {
  if (bytes.length > maxBytes) throw new Error("Divide el documento en archivos de hasta " + (maxBytes / 1024 / 1024) + " MB.");
  if (bytes.subarray(0, 4096).includes(0)) throw new Error("El archivo no parece texto. Selecciona PDF o un archivo HTML o Markdown UTF-8.");
  const header = /;\s*charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(contentType);
  const meta = /<meta[^>]+charset\s*=\s*["']?([a-z0-9_-]+)/i.exec(utf8.decode(bytes.subarray(0, 4096)));
  const requested = (header?.[1] ?? meta?.[1] ?? "utf-8").toLowerCase();
  const charset = ["latin1", "iso-8859-1", "windows-1252"].includes(requested) ? "windows-1252" : "utf-8";
  try {
    return cleanText(new TextDecoder(charset, { fatal: true }).decode(bytes));
  } catch {
    throw new Error("No se pudo leer la codificación. Guarda una copia del texto en UTF-8.");
  }
}

export function adventechPath(url) {
  const match = /^\/Adventech\/sabbath-school-lessons\/(?:stage|master|[a-f0-9]{40})\/src\/es\/(\d{4})-0([1-4])\/(\d{2})\/(0[1-7])\.md$/.exec(url.pathname);
  if (url.hostname !== ADVENTECH_HOST || !match) return null;
  const lessonNumber = Number(match[3]);
  if (lessonNumber < 1 || lessonNumber > 14) return null;
  return { suggestedLessonNumber: lessonNumber, suggestedDayId: DAYS[Number(match[4]) - 1] };
}

export function assertAdventechUrl(url) {
  if (!adventechPath(url)) throw new Error("Usa un enlace HTTPS al Markdown diario en el repositorio oficial de Adventech en español.");
}

export function adventechLessonUrls({ year, quarterNumber, lessonNumber }) {
  const numbers = [year, quarterNumber, lessonNumber];
  if (!numbers.every(Number.isInteger) || year < 2000 || year > 2200 ||
      quarterNumber < 1 || quarterNumber > 4 || lessonNumber < 1 || lessonNumber > 14) {
    throw new Error("Elige un año, trimestre y número de lección válidos de Adventech.");
  }
  const base = ADVENTECH_PREFIX + "/" + year + "-0" + quarterNumber + "/" + String(lessonNumber).padStart(2, "0");
  return DAYS.map((_, index) => base + "/0" + (index + 1) + ".md");
}

function referenceSuggestions(text) {
  const seen = new Map();
  for (const { reference } of findBibleReferenceMatches(text)) {
    if (reference.chapter < 1 || reference.verseStart < 0 ||
        reference.verseEnd !== undefined && reference.verseEnd < reference.verseStart ||
        reference.crossChapter && reference.crossChapter.chapter <= reference.chapter) continue;
    const key = JSON.stringify([
      reference.book, reference.chapter, reference.verseStart, reference.verseEnd,
      reference.crossChapter?.chapter, reference.crossChapter?.verseEnd,
    ]);
    if (!seen.has(key)) seen.set(key, reference.display);
    if (seen.size >= 150) break;
  }
  return [...seen.values()];
}

function suggestedKeyVerse(text) {
  const source = text.replace(/\*\*([^*\n]+)\*\*/g, "$1").replace(/__([^_\n]+)__/g, "$1");
  const match = /(?:^|\n)[ \t]*(?:#+[ \t]*)?(?:para memorizar|vers[ií]culo (?:clave|para memorizar)|texto de memoria)\b[ \t:]*([^\n]*)/i.exec(source);
  if (!match) return undefined;
  const nextParagraph = source.slice(match.index + match[0].length).trimStart().split("\n\n", 1)[0];
  const candidate = (match[1].trim() || nextParagraph).trim().replace(/^>\s*/, "").slice(0, 950);
  const references = findBibleReferenceMatches(candidate);
  if (references.length !== 1) return undefined;
  const [{ index, length, reference }] = references;
  const verseText = candidate.slice(0, index).trim()
    .replace(/^["“«*\s]+|["”»*_()\s]+$/g, "").trim();
  const trailing = candidate.slice(index + length).replace(/[.)"”»*_*\s]/g, "");
  if (verseText.length < 8 || trailing) return undefined;
  return { text: verseText, reference: reference.display };
}

function boundedFragments(fragments, warnings) {
  let size = 0;
  const output = [];
  for (const fragment of fragments) {
    if (size >= MAX_RESULT_SIZE || output.length >= MAX_FRAGMENTS) break;
    const text = fragment.text.slice(0, Math.min(MAX_FRAGMENT_SIZE, MAX_RESULT_SIZE - size)).trim();
    if (!text) continue;
    size += text.length;
    const clipped = text.length < fragment.text.length;
    const verse = suggestedKeyVerse(text);
    output.push({
      ...fragment, text, referenceSuggestions: referenceSuggestions([fragment.title, text].filter(Boolean).join("\n")),
      ...(verse && { suggestedKeyVerse: verse }),
      ...(clipped && { warnings: [...(fragment.warnings ?? []), "El fragmento es demasiado extenso. Divide el original para recuperar el resto."] }),
    });
  }
  if (output.length < fragments.length) warnings.push("Hay fragmentos fuera del límite del informe. Divide el original para recuperar el resto.");
  return output;
}

export async function extractContent({ kind, bytes, name, url, contentType = "" }, extractPdf, captureImage) {
  let fragments;
  let sourceLessonNumber;
  const warnings = [];
  const adventech = url && adventechPath(url);
  const originUrl = url?.href;
  const media = { origin: url, captureImage, images: [] };
  if (kind === "pdf") {
    const extracted = await extractPdf(bytes);
    warnings.push(...extracted.warnings);
    const context = marker(name);
    fragments = extracted.fragments.flatMap(page =>
      sectionize(page.rawText, context, { location: page.location, pdf: true }).map(fragment => ({
        ...fragment, ...(page.warnings && { warnings: page.warnings }),
      })),
    );
  } else {
    const text = decodeText(bytes, contentType, kind === "html" && captureImage ? MAX_IMPORT_BYTES : MAX_TEXT_BYTES);
    const context = { ...marker(name), ...adventech };
    sourceLessonNumber = context.suggestedLessonNumber;
    const structure = kind === "html" ? structuredHtml(text, name, context, media) : null;
    Object.assign(context, structure?.context ?? {});
    sourceLessonNumber = structure?.lessonNumber ?? context.suggestedLessonNumber;
    if (structure?.fragments) {
      fragments = structure.fragments.map(fragment => ({ ...context, ...fragment }));
      warnings.push(...(structure.warnings ?? []));
    }
    if (!structure?.fragments) {
      const normalized = kind === "html" ? htmlToMarkdown(text, media) : sanitizeMarkdownText(text, media);
      const content = kind === "markdown" ? frontmatter(normalized) : { markdown: normalized, metadata: {} };
      Object.assign(context, marker(content.metadata.title ?? ""), adventech);
      const date = normalizedDate(content.metadata.date ?? "");
      if (date) context.suggestedDate = date;
      const lesson = Number(content.metadata.lesson);
      if (!adventech && Number.isInteger(lesson) && lesson >= 1 && lesson <= 14) context.suggestedLessonNumber = lesson;
      const day = normalizedWord(content.metadata.day ?? "");
      if (!adventech && DAYS.includes(day)) context.suggestedDayId = day;
      fragments = sectionize(content.markdown, context, {
        location: originUrl ? "Página de origen" : "Documento",
        plaintext: kind === "text", single: Boolean(adventech),
      });
      if (fragments.length === 1 && content.metadata.title) fragments[0].title = content.metadata.title.slice(0, 170);
    }
  }
  if (media.ignoredImages) warnings.push("El HTML contiene más de 40 imágenes. Divide el documento para conservarlas todas.");
  if (!fragments.length && !warnings.length) warnings.push("No se reconoció contenido utilizable. Conserva el original y pega el texto para asignarlo manualmente.");
  fragments = boundedFragments(fragments, warnings);
  if (media.images.length) await attachReadingImages(fragments, media);
  return { fragments, warnings, ...(sourceLessonNumber && { sourceLessonNumber }) };
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
}

export function articleDocument(text, name = "lectura.html") {
  if (typeof text !== "string" || !text.trim() || encoder.encode(text).length > MAX_TEXT_BYTES) {
    throw new Error("La lectura debe tener contenido y pesar hasta 1 MB.");
  }
  const content = cleanText(text).split("\n").map(line => {
    const trimmed = line.trim();
    if (!trimmed) return "";
    if (/^#{1,6}\s/.test(trimmed)) return "<h2>" + escapeHtml(trimmed.replace(/^#{1,6}\s+/, "")) + "</h2>";
    if (trimmed.startsWith("> ")) return "<blockquote>" + escapeHtml(trimmed.slice(2)) + "</blockquote>";
    return "<p>" + escapeHtml(trimmed) + "</p>";
  }).join("\n");
  const bytes = encoder.encode('<!doctype html>\n<html lang="es">\n<head><meta charset="utf-8"><title>Lectura complementaria</title></head>\n<body><article>\n' +
    content + "\n</article></body>\n</html>\n");
  const safeName = originalName(name, "lectura.html").replace(/\.[^.]+$/, "") + ".html";
  return { name: safeName, sizeBytes: bytes.length, kind: "article", bytes };
}
