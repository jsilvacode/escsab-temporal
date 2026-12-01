import { inflateSync } from "fflate";
import { assetFormat, MAX_ASSET_BYTES } from "../lib/asset-format.mjs";
import {
  adventechPath, articleDocument, assertAdventechUrl, detectType, extractContent, MAX_IMPORT_BYTES,
} from "../lib/ingest-text.mjs";
import { extensionOf, originalName } from "../lib/file-names.mjs";
import { digest } from "./vault.mjs";

export function publicSource(value) {
  let url;
  try { url = new URL(value); } catch { throw new Error("Ingresa un enlace HTTPS válido."); }
  const publicDomain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]+$/i;
  if (url.protocol !== "https:" || url.username || url.password || url.port || !publicDomain.test(url.hostname) ||
      /\.(?:local|localhost|internal|lan|home|test)$/i.test(url.hostname)) {
    throw new Error("Usa un enlace HTTPS a un sitio público.");
  }
  url.hash = "";
  return url;
}

export async function downloadSource(value, { allowedHosts, allowMissing = false, maxBytes = MAX_IMPORT_BYTES } = {}) {
  const target = publicSource(value);
  if (allowedHosts && !allowedHosts.includes(target.hostname)) throw new Error("Este dominio no está autorizado para la fuente.");
  let response;
  try {
    response = await fetch(target, { credentials: "omit", referrerPolicy: "no-referrer",
      redirect: allowedHosts ? "error" : "follow", signal: AbortSignal.timeout(25_000) });
  } catch {
    throw new Error("No se pudo abrir el enlace desde el navegador. Guarda la página o el archivo y súbelo al panel.");
  }
  if (allowMissing && [404, 410].includes(response.status)) return { missing: true, url: target };
  if (!response.ok) {
    throw new Error(`La fuente respondió con el código ${response.status}. Revisa el enlace o sube el archivo.`);
  }
  const url = publicSource(response.url);
  if (adventechPath(target)) assertAdventechUrl(url);
  const limit = Math.min(maxBytes, MAX_ASSET_BYTES);
  if (!response.body || Number(response.headers.get("Content-Length")) > limit) {
    throw new Error("La fuente está vacía o supera el límite de descarga.");
  }
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.length;
      if (size > limit) throw new Error("La fuente supera el límite de descarga.");
      chunks.push(chunk);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
  return { bytes, url, contentType: response.headers.get("Content-Type") ?? "" };
}

export function validateLocalAsset(name, bytes) {
  return assetFormat(name, bytes, (data, max) => inflateSync(data, { out: new Uint8Array(max) }));
}

export async function analyzeSource(source, persistOriginal, captureImage) {
  const { bytes, url, contentType = "", name = originalName(url?.pathname, "Documento") } = source;
  if (!bytes.length || bytes.length > MAX_IMPORT_BYTES) throw new Error("El original debe tener contenido y pesar hasta 24 MB.");
  const { extractPdf } = await import("./pdf.mjs");
  const kind = detectType(url?.pathname ?? name, bytes, adventechPath(url ?? {}) ? "adventech" : "auto", contentType);
  const result = { kind, name, sha256: await digest(bytes), ...(url && { originUrl: url.href }) };
  await persistOriginal?.(bytes, result.sha256);
  return { ...result, ...await extractContent({ kind, bytes, name, url, contentType }, extractPdf, captureImage) };
}

export function readingImageCapture(files, vault) {
  const byName = new Map();
  if (files.length > 40 || files.reduce((sum, file) => sum + file.size, 0) > 64 * 1024 * 1024) {
    throw new Error("Adjunta hasta 40 imágenes y un máximo de 64 MB en total.");
  }
  for (const file of files) {
    const name = originalName(file.name, "").normalize("NFC").toLowerCase();
    byName.set(name, byName.has(name) ? null : file);
  }
  const stored = new Map();
  return async ({ name, base64 }) => {
    const key = name.normalize("NFC").toLowerCase();
    if (!base64 && !byName.get(key)) {
      return byName.has(key) ? { issue: "Hay dos adjuntos con este nombre. Elige el archivo desde la ficha." } : undefined;
    }
    if (!base64 && stored.has(key)) return stored.get(key);
    let bytes, format;
    try {
      if (base64) {
        const encoded = base64.replace(/\s/g, "");
        if (encoded.length > Math.ceil(8 * 1024 * 1024 / 3) * 4) throw new Error("La imagen incrustada supera los 8 MB.");
        bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0));
      } else {
        const file = byName.get(key);
        if (file.size > MAX_ASSET_BYTES) throw new Error("La imagen supera los 32 MB.");
        bytes = new Uint8Array(await file.arrayBuffer());
      }
      format = assetFormat(name, bytes);
      if (format.kind !== "image") throw new Error("El archivo no es una imagen compatible.");
    } catch {
      return { issue: "No pudimos leer esta imagen. Adjunta un PNG, JPG, GIF o WebP desde la ficha." };
    }
    const sha256 = await digest(bytes);
    await vault.putAsset(bytes, sha256);
    const asset = { asset: { ...format, sha256 } };
    if (!base64) stored.set(key, asset);
    return asset;
  };
}

export async function prepareAsset(form, download = downloadSource) {
  const file = form.get("file");
  const article = form.get("article");
  if (typeof article === "string" && article.trim()) {
    return articleDocument(article, String(form.get("name") || "lectura.html"));
  }
  const sourceUrl = form.get("sourceUrl");
  if (form.get("asArticle") === "true" && sourceUrl) {
    const source = await download(sourceUrl);
    const result = await analyzeSource(source);
    if (!["html", "markdown", "text"].includes(result.kind)) throw new Error("Para una lectura en PDF, selecciona el tipo PDF.");
    const text = result.fragments.map(part => [part.title && "## " + part.title, part.text].filter(Boolean).join("\n\n")).join("\n\n");
    return { ...articleDocument(text, result.name), originUrl: source.url.href };
  }
  if (!(file instanceof File) || !file.size || file.size > MAX_ASSET_BYTES) {
    throw new Error("Selecciona un archivo de hasta 32 MB.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const name = originalName(file.name, "material");
  if (form.get("asArticle") === "true") {
    const result = await analyzeSource({ name, bytes });
    if (!["html", "markdown", "text"].includes(result.kind)) throw new Error("Usa HTML, Markdown o texto para el artículo.");
    const text = result.fragments.map(part => [part.title && "## " + part.title, part.text].filter(Boolean).join("\n\n")).join("\n\n");
    return articleDocument(text, name);
  }
  if (form.get("asAttachment") === "true" || !/^\.(?:pdf|pptx|mp3|mp4|png|jpe?g|gif|webp)$/i.test(extensionOf(name))) {
    return { name, kind: "attachment", sizeBytes: bytes.length, bytes };
  }
  const format = validateLocalAsset(name, bytes);
  return { ...format, bytes };
}
