import { discoverReviewSource } from "../lib/review-source-discovery.mjs";
import { compareImport, importPieceKey, importVersion, restoreImportVersion } from "./import-review.mjs";
import { findBibleReferenceMatches } from "../../src/lib/bibleReferenceParser.ts";
import { applyChange, chileDate, listQuarters, publicationIssues, resourceAssetUrls } from "../lib/catalog-model.mjs";
import { adventechLessonUrls, lessonIndexLinks } from "../lib/ingest-text.mjs";
import { assignImportedFragment, importDestination, referenceLabels } from "../lib/lesson-import.mjs";
import { editorialResourcePath, mergeEditorialSnapshot, publishableSnapshot, reviewSourceIdentity, sameEditorialValue } from "../lib/publication-model.mjs";
import { pendingEditorialPieces, projectEditorialSelection, releasePages } from "../lib/editorial-selection.mjs";
import { discoverResourceIndex } from "../lib/resource-discovery.mjs";
import { inspectCandidate, resourceAt } from "../lib/resource-media.mjs";
import { resolveSiteImages } from "../lib/site-images.mjs";
import { githubClient, repository } from "./github.mjs";
import { analyzeSource, downloadSource, prepareAsset, publicSource, readingImageCapture, validateLocalAsset } from "./import.mjs";
import { sandboxClient } from "./sandbox.mjs";
import { digest, openVault } from "./vault.mjs";

const user = { id: "rmedina", username: "rmedina", role: "editor" };
const working = "cambios";
const capabilities = { browser: true, edit: true, manageSite: true, sources: true };
const encoder = new TextEncoder();
const iso = () => new Date().toISOString();
const value = value => ({ value });
const saved = value => ({ value, write: true });
const pending = publication => ["submitting", "validating", "deploying"].includes(publication?.state);

async function checkVisible(path) {
  const response = await fetch(path, { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(6_000) });
  return response.ok;
}

async function deployedCatalog() {
  const response = await fetch("/admin/catalog.json", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error("No se pudo leer el contenido publicado. Recarga el panel.");
  return response.json();
}

function initialState(data) {
  const { snapshot, commit } = data;
  return {
    connection: "",
    draft: { title: "Cambios del sitio", base: snapshot, snapshot, commit, version: 1, updatedAt: iso() },
    publication: null,
    jobs: [],
    assets: {},
    history: [],
    staging: false,
    publicationSnapshot: null,
  };
}

function heading({ draft, publication, staging }) {
  return { id: working, title: draft.title, version: draft.version, updatedAt: draft.updatedAt, ownerId: user.id,
    status: pending(publication) && !staging ? "building" : "editing" };
}

function description(state) {
  return {
    draft: { ...heading(state), snapshot: state.draft.snapshot },
    issues: publicationIssues(state.draft.snapshot, { allowPartialNonActive: state.staging, allowTestActivation: state.staging }),
    history: state.history, release: state.publication,
    pieces: state.staging ? pendingEditorialPieces(state.draft.base, state.draft.snapshot) : [],
    commit: state.draft.commit,
    canUndoEdit: state.previousEdit?.version === state.draft.version && !pending(state.publication),
    importVersions: Object.keys(state.importVersions ?? {}),
  };
}

function changeDraft(state, snapshot, action, comment) {
  if (sameEditorialValue(state.draft.snapshot, snapshot)) return description(state);
  state.previousEdit = { snapshot: state.draft.snapshot, version: state.draft.version + 1 };
  state.draft.snapshot = snapshot;
  state.draft.version++;
  state.draft.updatedAt = iso();
  state.history = [{ action, comment, actor: user.username, createdAt: state.draft.updatedAt }, ...state.history].slice(0, 60);
  return description(state);
}

function requireEditing(state, version, action) {
  if (pending(state.publication) && (!state.staging || ["publish", "undo", "undo-local"].includes(action))) {
    throw new Error("La copia se está actualizando. Puedes seguir editando; espera a que termine antes de volver a publicarla.");
  }
  if (version !== undefined && version !== state.draft.version) {
    throw new Error("Hay cambios nuevos en otra pestaña. Actualiza el panel antes de guardar.");
  }
}

function getJob(state, id) {
  const job = state.jobs.find(item => item.id === id);
  if (!job) throw new Error("La importación ya no está disponible.");
  return job;
}

function importInputs(form, target) {
  const files = form.getAll("files").filter(file => file instanceof File && file.size);
  const urls = String(form.get("urls") ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const text = String(form.get("text") ?? "").trim();
  const sources = [
    ...files.map(file => ({ name: file.name, file })),
    ...urls.map(url => ({ name: url, url, index: form.get("index") === "true" })),
    ...(text ? [{ name: "Texto pegado", text }] : []),
  ];
  const limit = target?.level === "quarter" ? 98 : 12;
  if (!sources.length || sources.length > limit) throw new Error("La importación admite de 1 a " + limit + " fuentes.");
  if (["introduction", "lesson", "day"].includes(target?.element) && sources.length !== 1) {
    throw new Error("Para importar una introducción, una lección o un día, usa una sola fuente. Para varias lecciones, elige Trimestre completo.");
  }
  if (form.get("index") === "true" && (urls.length !== 1 || files.length || text)) {
    throw new Error("Para explorar un índice, pega solo el enlace de esa página.");
  }
  return sources;
}

function assignSuggestions(result, snapshot, target, hint) {
  if (!target) return;
  const grouped = new Map();
  result.fragments = result.fragments.flatMap(fragment => {
    const merged = { ...hint, ...fragment };
    const destination = importDestination(snapshot, target, merged);
    if (!destination) return [merged];
    if (target.element === "lesson") return [{ ...merged, destination }];
    const context = [destination.lessonId, destination.dayId];
    if (target.level === "day") context.push(merged.suggestedLessonNumber, merged.suggestedDayId, merged.suggestedDate);
    const key = context.join("/");
    const earlier = grouped.get(key);
    if (earlier) {
      earlier.text += "\n\n" + fragment.text;
      if (fragment.readingImages) (earlier.readingImages ??= []).push(...fragment.readingImages);
      earlier.referenceSuggestions = referenceLabels(earlier.text);
      return [];
    }
    merged.destination = destination;
    grouped.set(key, merged);
    return [merged];
  });
}

async function buildJob(vault, sources, download, snapshot, target, captureImage) {
  const items = [];
  const queue = [...sources];
  for (const source of queue) {
    let original;
    const remember = async (bytes, checksum) => {
      await vault.putAsset(bytes, checksum);
      original = checksum;
    };
    try {
      if (source.index) {
        const index = await download(source.url);
        const links = lessonIndexLinks(index.bytes, index.url);
        if (!links.length) throw new Error("No se encontraron enlaces directos a las lecciones en esta página.");
        queue.push(...links);
        continue;
      }
      if (source.file?.size > 24 * 1024 * 1024) throw new Error("El archivo supera los 24 MB. Divídelo antes de subirlo.");
      const prepared = source.url ? await download(source.url)
        : { name: source.name, bytes: source.file ? new Uint8Array(await source.file.arrayBuffer()) : encoder.encode(source.text) };
      const result = await analyzeSource(prepared, remember, captureImage);
      assignSuggestions(result, snapshot, target, source.hint);
      items.push({ name: result.name, result, original, status: "ready" });
    } catch (error) {
      items.push({ name: source.name, error: error.message, original, status: "failed" });
    }
  }
  const failures = items.filter(item => item.status === "failed").length;
  return { id: crypto.randomUUID(), createdAt: iso(), items, target,
    status: failures ? failures === items.length ? "failed" : "partial" : "ready" };
}

async function cachePreviousImages(vault, images) {
  for (const { asset } of images ?? []) {
    if (!asset || !/^\/images\/editorial\/\d{4}-q[1-4]\/lectura-[a-f0-9]{12}\.(?:png|jpe?g|gif|webp)$/.test(asset.url)) continue;
    try {
      await vault.getAsset(asset.sha256);
      continue;
    } catch { /* Check the published copy when working from another browser. */ }
    try {
      const response = await fetch(asset.url, { cache: "no-store", signal: AbortSignal.timeout(5_000) });
      if (!response.ok || Number(response.headers.get("Content-Length")) > asset.sizeBytes) continue;
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.length === asset.sizeBytes && await digest(bytes) === asset.sha256) await vault.putAsset(bytes, asset.sha256);
    } catch { /* Text remains recoverable when the old image is unavailable. */ }
  }
}

async function applied(state, job, { assignments, review, choices }, vault) {
  const comparison = await compareImport(state.draft.snapshot, job, assignments);
  const replacements = new Map();
  if (review) {
    if (!Array.isArray(choices) || choices.length > 105) throw new Error("Revisa las lecturas antes de guardar.");
    for (const row of choices) {
      if (typeof row?.key !== "string" || !Array.isArray(row.fields)) throw new Error("Revisa las lecturas antes de guardar.");
      replacements.set(row.key, new Set(row.fields));
    }
  }
  let snapshot = state.draft.snapshot;
  const previous = { ...state.importVersions };
  let changed = 0;
  for (const row of comparison) {
    const preserve = review ? row.fields.filter(field => field.kind === "keep" ||
      field.kind === "conflict" && !replacements.get(row.key)?.has(field.name)).map(field => field.name) : [];
    if (review && row.fields.every(field => preserve.includes(field.name))) continue;
    const updated = assignImportedFragment(snapshot, job, row.data, { preserve, fingerprints: row.fingerprints });
    if (sameEditorialValue(snapshot, updated)) continue;
    const before = importVersion(snapshot, row.scope);
    const after = importVersion(updated, row.scope);
    const { contentSource: _old, ...oldReading } = before.reading;
    const { contentSource: _new, ...newReading } = after.reading;
    if (!sameEditorialValue({ ...before, reading: oldReading }, { ...after, reading: newReading })) {
      const nextAssets = new Set(after.reading.readingImages?.map(image => image.asset?.sha256));
      await cachePreviousImages(vault, before.reading.readingImages?.filter(image => image.asset && !nextAssets.has(image.asset.sha256)));
      delete previous[row.key];
      previous[row.key] = { scope: row.scope, before, appliedLessonTitle: after.lessonTitle };
    }
    snapshot = updated;
    ++changed;
  }
  if (changed) state.importVersions = Object.fromEntries(Object.entries(previous).slice(-120));
  return { ...changeDraft(state, snapshot, "import.applied", changed + " lectura(s)"), imported: changed };
}

async function recoverImport(state, data, vault) {
  const key = importPieceKey(data);
  const record = state.importVersions?.[key];
  if (!record) throw new Error("Esta ficha no tiene una versión anterior de importación en este navegador.");
  const copy = structuredClone(record);
  const published = new Map(resourceAssetUrls(state.draft.base).map(asset => [asset.url, asset.sha256]));
  let missingImages = 0;
  for (const image of copy.before.reading.readingImages ?? []) {
    if (!image.asset || published.get(image.asset.url) === image.asset.sha256) continue;
    try { await vault.getAsset(image.asset.sha256); }
    catch { delete image.asset; ++missingImages; }
  }
  const snapshot = restoreImportVersion(state.draft.snapshot, copy);
  delete state.importVersions[key];
  return { ...changeDraft(state, snapshot, "import.restored", key), missingImages };
}

function edit(state, { action, data }) {
  let snapshot = state.draft.snapshot;
  if (action === "site.update") {
    const fields = resolveSiteImages(data, id => Object.hasOwn(state.assets, id) && state.assets[id]);
    snapshot = applyChange(snapshot, action, fields);
  } else if (action === "reading-image.attach") {
    const asset = Object.hasOwn(state.assets, data.assetId) && state.assets[data.assetId];
    if (asset?.kind !== "image") throw new Error("Selecciona una imagen PNG, JPG, GIF o WebP.");
    snapshot = applyChange(snapshot, action, { ...data, asset });
  } else if (action === "resource.upsert") {
    const { assetId, asset: _asset, sourceUrl: _sourceUrl, ...fields } = data;
    if (assetId) {
      fields.asset = Object.hasOwn(state.assets, assetId) && state.assets[assetId];
      if (!fields.asset) throw new Error("Carga otra vez el archivo antes de guardar.");
    } else if (fields.url?.startsWith("https://")) {
      const host = publicSource(fields.url).hostname;
      snapshot = applyChange(snapshot, "resource.host.allow", { quarterId: fields.quarterId, host });
    }
    snapshot = applyChange(snapshot, action, fields);
  } else if (action === "quarter.update") {
    const { coverImageAssetId, coverImageAsset: _coverAsset, ...fields } = data;
    if (coverImageAssetId) {
      fields.coverImageAsset = Object.hasOwn(state.assets, coverImageAssetId) && state.assets[coverImageAssetId];
      if (!fields.coverImageAsset) throw new Error("Selecciona de nuevo la portada antes de guardar.");
    }
    if (Object.hasOwn(fields, "description") && !data.introduction?.studyReferences) {
      fields.introduction = { ...data.introduction, studyReferences: referenceLabels(fields.description).slice(0, 150) };
    }
    if (fields.introduction) {
      const { imageAssetId, imageAsset: _imageAsset, readingImages: _readingImages, ...introduction } = fields.introduction;
      if (imageAssetId) {
        introduction.imageAsset = Object.hasOwn(state.assets, imageAssetId) && state.assets[imageAssetId];
        if (!introduction.imageAsset) throw new Error("Carga otra vez la imagen antes de guardar.");
      }
      fields.introduction = introduction;
    }
    snapshot = applyChange(snapshot, action, fields);
  } else if (action === "lesson.update") {
    const { imageAssetId, imageAsset: _imageAsset, ...fields } = data;
    if (imageAssetId) {
      fields.imageAsset = Object.hasOwn(state.assets, imageAssetId) && state.assets[imageAssetId];
      if (!fields.imageAsset) throw new Error("Carga otra vez la imagen antes de guardar.");
    }
    snapshot = applyChange(snapshot, action, fields);
  } else {
    const { contentSource: _source, readingImages: _readingImages, imageAsset: _image, imageAssetId, ...fields } = data;
    if (action === "day.update") {
      if (imageAssetId) {
        fields.imageAsset = Object.hasOwn(state.assets, imageAssetId) && state.assets[imageAssetId];
        if (fields.imageAsset?.kind !== "image") throw new Error("Selecciona otra vez la imagen de la lectura.");
      }
      if (typeof fields.contentMarkdown === "string" && !fields.studyReferences) {
        fields.studyReferences = referenceLabels(fields.contentMarkdown).slice(0, 150);
      }
    }
    snapshot = applyChange(snapshot, action, fields, { allowTestActivation: state.staging });
  }
  return changeDraft(state, snapshot, action, [data.quarterId, data.lessonId, data.dayId].filter(Boolean).join(" · "));
}

function finishPublication(state, deployed) {
  const { draft, publication } = state;
  const mergeBase = state.publicationSnapshot ?? draft.base;
  try {
    draft.snapshot = mergeEditorialSnapshot(mergeBase, draft.snapshot, deployed.snapshot);
  } catch (error) {
    publication.error = "El sitio se actualizó. Conservamos tus cambios locales. Revisa las secciones que cambiaron en ambos.";
    publication.details = error.details;
  }
  draft.base = deployed.snapshot;
  draft.commit = deployed.commit;
  draft.version++;
  publication.state = "published";
  publication.finishedAt = iso();
  state.publicationSnapshot = null;
}

async function checkPublication(state, sandbox, readDeployed, createGitHub, checkPage) {
  const publication = state.publication;
  if (!pending(publication)) return value(description(state));
  try {
    if (sandbox) {
      const phase = await sandbox.status(publication.candidate);
      const deployed = phase.state === "published" ? await readDeployed() : null;
      if (deployed && !(await Promise.all((publication.pages ?? []).map(checkPage))).every(Boolean)) {
        Object.assign(publication, { state: "failed", error: "La comprobación no pudo abrir una página publicada en la copia." });
        return saved(description(state));
      }
      Object.assign(publication, { error: null }, phase);
      if (deployed) finishPublication(state, deployed);
      return saved(description(state));
    }
    const github = createGitHub(state.connection);
    if (publication.state === "submitting") {
      await github.submit(publication);
      publication.state = "validating";
      publication.error = null;
      return saved(description(state));
    }
    const phase = await github.check(publication);
    Object.assign(publication, phase, { error: null });
    if (phase.state === "deploying") {
      const deployed = await readDeployed();
      if (await github.includes(deployed.commit ?? "", publication.candidate) &&
          (await Promise.all((publication.pages ?? []).map(checkPage))).every(Boolean)) {
        finishPublication(state, deployed);
        const revision = { id: publication.candidate, before: publication.before, at: publication.finishedAt,
          label: publication.kind === "undo" ? "Reversión editorial" : "Publicación editorial", canUndo: Boolean(publication.before) };
        state.revisions = [revision, ...(state.revisions ?? [])].slice(0, 20);
      }
    }
    const elapsed = Date.now() - Date.parse(publication.queuedAt);
    if (phase.state === "validating" && !phase.log && elapsed > 15 * 60_000) {
      publication.state = "failed";
      publication.error = "GitHub aún no inició la validación. Reintenta desde el panel.";
    }
    if (phase.state === "deploying" && pending(publication) && elapsed > 30 * 60_000) {
      publication.state = "failed";
      publication.error = "GitHub aplicó los cambios. Este dominio aún no muestra esa versión. Revisa Vercel en Ajustes técnicos.";
    }
  } catch (error) {
    publication.error = error.message;
    if ([401, 403, 404, 409, 422].includes(error.status)) publication.state = "failed";
  }
  return saved(description(state));
}

function sourceReview(state, quarterId, sourceId) {
  const quarter = state.draft.snapshot.quarters[quarterId];
  const automation = quarter?.resourceAutomation;
  const source = automation?.reviewSources?.find(item => item.id === sourceId);
  if (!source) throw new Error("Selecciona una fuente guardada para este trimestre.");
  const key = quarterId + "/" + sourceId;
  const signature = reviewSourceIdentity(source);
  const local = state.sourceReviews?.[key];
  const record = local?.signature === signature ? local : { signature, history: [], reviewed: {} };
  const scheduled = automation.reviewSourceResults?.[sourceId];
  const automatic = scheduled?.sourceSignature === signature ? scheduled : undefined;
  const manual = record.result;
  const newest = !automatic || manual?.lastCheckedAt > automatic.lastCheckedAt ? manual : automatic;
  const result = newest?.state === "pending" && automatic?.state === "ready"
    ? { ...newest, candidates: automatic.candidates } : newest;
  const candidates = (result?.candidates ?? []).map(candidate => ({
    ...candidate, reviewed: Object.hasOwn(record.reviewed, candidate.url) &&
      record.reviewed[candidate.url].checksum === (candidate.checksum ?? ""),
  }));
  return { quarter, source, key, signature, record, outcome: {
    candidates, warnings: result?.warnings ?? [],
    automaticAt: automatic?.lastCheckedAt, manualAt: manual?.lastCheckedAt,
    history: record.history,
  } };
}

function storeSourceReview(state, key, record) {
  const reviews = { ...state.sourceReviews };
  delete reviews[key];
  reviews[key] = record;
  state.sourceReviews = Object.fromEntries(Object.entries(reviews).slice(-140));
}

async function checkMediaSource(vault, quarterId, type, download) {
  const key = quarterId + "/" + type;
  const { quarter, source } = await vault.transact(state => {
    requireEditing(state);
    const quarter = state.draft.snapshot.quarters[quarterId];
    const source = quarter?.resourceAutomation?.sourceIndexes?.[type];
    if (!source?.url) throw new Error("Guarda el enlace de la fuente antes de revisarla.");
    return value({ quarter, source });
  });
  const allowedHosts = quarter.resourceAutomation.allowedSourceHosts ?? [];
  const findings = [];
  const messages = [];
  const validate = async (name, bytes) => ({ ...validateLocalAsset(name, bytes), sha256: await digest(bytes) });
  try {
    const discovered = await discoverResourceIndex({ url: source.url, quarter, type }, { allowedHosts, downloadSource: download });
    messages.push(...discovered.warnings);
    let budget = 64 * 1024 * 1024;
    for (let offset = 0; offset < discovered.candidates.length; offset += 3) {
      if (budget <= 0) {
        messages.push("La revisión alcanzó su límite. Los demás archivos siguen disponibles para una nueva comprobación.");
        break;
      }
      const group = await Promise.all(discovered.candidates.slice(offset, offset + 3).map(candidate =>
        inspectCandidate(candidate, allowedHosts, download, resourceAt(quarter, candidate), validate)));
      for (const result of group) {
        if (result.state === "ready") { findings.push(result); budget -= result.asset.sizeBytes; }
        else if (result.state !== "unchanged") messages.push(result.candidate.title + " · " + result.message);
      }
    }
  } catch (error) { messages.push(error.message); }
  return vault.transact(async state => {
    requireEditing(state);
    let snapshot = state.draft.snapshot;
    const settings = snapshot.quarters[quarterId]?.resourceAutomation;
    if (!sameEditorialValue(settings?.sourceIndexes?.[type], source) || !sameEditorialValue(settings?.allowedSourceHosts ?? [], allowedHosts)) {
      throw new Error("La fuente cambió. Compruébala de nuevo desde su ficha.");
    }
    const incorporated = [];
    for (const { candidate, bytes, asset, url } of findings) {
      const existing = resourceAt(snapshot.quarters[quarterId], candidate);
      if (!sameEditorialValue(existing, resourceAt(quarter, candidate))) {
        messages.push(candidate.title + " · Se conservó una edición que se guardó durante la revisión.");
        continue;
      }
      try {
        const fields = { ...candidate, quarterId, id: existing?.id };
        const updated = applyChange(snapshot, "resource.upsert", bytes ? { ...fields, asset, sourceUrl: url } : { ...fields, url });
        if (bytes) await vault.putAsset(bytes, asset.sha256);
        snapshot = updated;
        incorporated.push(candidate.title);
      } catch (error) { messages.push(candidate.title + " · " + error.message); }
    }
    const result = { url: source.url, at: iso(), incorporated, messages: messages.slice(0, 12) };
    const history = state.mediaReviews?.[key] ?? [];
    (state.mediaReviews ??= {})[key] = [result, ...history].slice(0, 8);
    if (incorporated.length) changeDraft(state, snapshot, "resource.upsert", `${incorporated.length} material(es) desde una fuente`);
    return saved({ ...result, draft: description(state) });
  });
}

export async function createBrowserRequest({
  open = openVault, readDeployed = deployedCatalog, createGitHub = githubClient, checkPage = checkVisible,
  readSource = downloadSource,
} = {}) {
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  const isSandbox = document.documentElement.hasAttribute("data-cms-sandbox");
  const isStaging = isSandbox || document.documentElement.hasAttribute("data-cms-staging");
  if (isSandbox && !local) throw new Error("La copia de pruebas debe abrirse en la dirección local de este equipo.");
  const sandbox = isSandbox ? sandboxClient() : null;
  const download = sandbox?.download ?? readSource;
  const vault = await open();
  let lastSiteCheck = 0;

  async function updateBase(state) {
    if (pending(state.publication) || !sandbox && Date.now() - lastSiteCheck < 15_000) return false;
    lastSiteCheck = Date.now();
    try {
      if (sandbox && (await sandbox.history()).history[0]?.id === state.draft.commit) return false;
      const { snapshot, commit } = await readDeployed();
      const draft = state.draft;
      if (!commit || commit === draft.commit) return false;
      draft.snapshot = mergeEditorialSnapshot(draft.base, draft.snapshot, snapshot);
      draft.base = snapshot;
      draft.commit = commit;
      draft.version++;
      draft.updatedAt = iso();
      return true;
    } catch {
      // An offline or conflicting draft keeps its previous base until publication is reviewed.
      return false;
    }
  }
  return async function request(path, { method = "GET", data } = {}) {
    if (path === "session" && method === "GET") {
      return { user: vault.unlocked ? user : null, setup: !await vault.exists() };
    }
    if (path === "login" && method === "POST") {
      if (data.username?.toLowerCase().trim() !== user.username || typeof data.password !== "string" || data.password.length > 200) {
        throw new Error("Usa el usuario rmedina y tu contraseña de este navegador.");
      }
      const setup = !await vault.exists();
      if (setup && data.password.length < 8) throw new Error("Crea una contraseña de 8 caracteres o más.");
      const initial = setup ? initialState(await readDeployed()) : null;
      if (initial) initial.staging = isStaging;
      await vault.unlock(data.password, initial);
      return { user };
    }
    if (!vault.unlocked) throw Object.assign(new Error("Vuelve a ingresar con tu contraseña."), { status: 401 });
    if (path === "logout" && method === "POST") {
      await vault.transact(() => { vault.lock(); });
      return { user: null };
    }
    if (path === "references" && method === "POST") {
      if (typeof data.text !== "string" || data.text.length > 200_000) throw new Error("El texto supera el tamaño permitido.");
      return { references: findBibleReferenceMatches(data.text).slice(0, 300).map(match => match.reference) };
    }
    if (path === "source/check" && method === "POST") {
      if (data.url?.startsWith("/recursos/")) {
        editorialResourcePath(data.url);
        const response = await fetch(data.url, { method: "HEAD", cache: "no-store" });
        if (!response.ok) throw new Error("El archivo aún no está disponible en el sitio publicado.");
        return { url: data.url, contentType: response.headers.get("Content-Type") };
      }
      const source = await download(data.url);
      return { url: source.url.href, size: source.bytes.byteLength, contentType: source.contentType };
    }
    const mediaPath = /^drafts\/cambios\/media-source\/(\d{4}-q[1-4])\/(audio|ppt)$/.exec(path);
    if (mediaPath) {
      const [, quarterId, type] = mediaPath;
      if (method === "POST") return checkMediaSource(vault, quarterId, type, download);
      if (method === "GET") return vault.transact(state => value({ history: state.mediaReviews?.[quarterId + "/" + type] ?? [] }));
    }
    const reviewPath = /^drafts\/cambios\/review-source\/(\d{4}-q[1-4])\/([a-z0-9][a-z0-9-]{0,63})$/.exec(path);
    if (reviewPath) {
      const [, quarterId, sourceId] = reviewPath;
      if (method === "GET") return vault.transact(state => value(sourceReview(state, quarterId, sourceId).outcome));
      if (method === "POST" && data?.mark === true) {
        return vault.transact(state => {
          const current = sourceReview(state, quarterId, sourceId);
          const candidate = current.outcome.candidates.find(item => item.url === data.url && (item.checksum ?? "") === (data.checksum ?? ""));
          if (!candidate) throw new Error("El documento cambió. Actualiza los resultados antes de marcarlo.");
          current.record.reviewed[candidate.url] = { checksum: candidate.checksum ?? "", at: iso() };
          current.record.reviewed = Object.fromEntries(Object.entries(current.record.reviewed).slice(-180));
          storeSourceReview(state, current.key, current.record);
          return saved(sourceReview(state, quarterId, sourceId).outcome);
        });
      }
      if (method === "POST") {
        const initial = await vault.transact(state => value(sourceReview(state, quarterId, sourceId)));
        if (initial.source.enabled === false) throw new Error("Reanuda la fuente para comprobarla.");
        let result;
        try {
          result = await discoverReviewSource(initial.source, {
            quarter: initial.quarter, allowedHosts: initial.quarter.resourceAutomation.allowedSourceHosts ?? [], download,
          });
        } catch (error) {
          result = { state: "pending", candidates: [], warnings: [error.message] };
        }
        return vault.transact(state => {
          const current = sourceReview(state, quarterId, sourceId);
          if (current.signature !== initial.signature || current.source.enabled === false) throw new Error("La fuente cambió. Compruébala de nuevo desde su ficha.");
          const lastCheckedAt = iso();
          current.record.result = { ...result, lastCheckedAt };
          current.record.history = [{ at: lastCheckedAt, candidates: result.candidates.length, state: result.state },
            ...current.record.history].slice(0, 8);
          storeSourceReview(state, current.key, current.record);
          return saved(sourceReview(state, quarterId, sourceId).outcome);
        });
      }
    }
    return vault.transact(async state => {
      state.staging = isStaging;
      let migrated = false;
      if (state.publication?.state === "submitting" && state.publication.intent !== "manual") {
        state.publication.state = "failed";
        state.publication.error = "Este envío quedó pendiente en una versión anterior. Revisa las piezas y elige qué publicar.";
        state.publicationSnapshot = null;
        migrated = true;
      }
      if (path === "dashboard" && method === "GET") {
        const { base } = state.draft;
        const quarters = listQuarters(base);
        const sandboxState = sandbox ? await sandbox.history().catch(() => null) : null;
        return value({ user, capabilities: { ...capabilities, sandbox: isSandbox, staging: isStaging }, connected: isSandbox || !local && Boolean(state.connection),
          connection: { repository, branch: "main", verifiedAt: state.connectionVerifiedAt, head: state.connectionHead },
          revisions: sandboxState?.history ?? state.revisions ?? [], drafts: [heading(state)],
          live: { today: chileDate(), ...(sandboxState?.live ?? { quarters, activeQuarterId: quarters.find(quarter => quarter.active)?.id,
            schedule: base.registry.scheduledActivation }) } });
      }
      if (path === "publication/connect" && method === "POST") {
        if (local) throw new Error("Para ensayar la publicación local, abre la copia de pruebas del sitio.");
        const token = String(data.token ?? "").trim();
        if (!/^github_pat_[A-Za-z0-9_]{30,240}$/.test(token)) throw new Error("Pega el acceso de tipo fine-grained que te entregó GitHub.");
        const result = await createGitHub(token).validate();
        state.connection = token;
        state.connectionVerifiedAt = iso();
        state.connectionHead = result.main;
        return saved({ connected: true });
      }
      if (path === "publication/disconnect" && method === "POST") {
        if (pending(state.publication)) throw new Error("Espera a que termine el envío para desconectar GitHub.");
        state.connection = "";
        delete state.connectionVerifiedAt;
        delete state.connectionHead;
        return saved({ connected: false });
      }
      const [, id, action, jobId, operation, index] = path.split("/");
      if (!path.startsWith("drafts/") || id !== working) throw new Error("El panel no reconoce esta operación.");
      if (!action && method === "GET") {
        const updated = await updateBase(state);
        return (updated || migrated ? saved : value)(description(state));
      }
      if (action === "check" && method === "POST") {
        if (migrated) return saved(description(state));
        return checkPublication(state, sandbox, readDeployed, createGitHub, checkPage);
      }
      if (action === "preview-resource" && method === "GET") {
        const asset = resourceAssetUrls(state.draft.snapshot).find(item => item.sha256 === jobId && item.url.startsWith("/recursos/"));
        if (!asset) throw new Error("El archivo no pertenece al contenido en edición.");
        const ext = asset.url.split(".").at(-1).toLowerCase();
        const types = { html: "text/html", pdf: "application/pdf", mp3: "audio/mpeg", mp4: "video/mp4" };
        return value(new Blob([await vault.getAsset(asset.sha256)], { type: types[ext] ?? "application/octet-stream" }));
      }
      if (action === "preview-image" && method === "GET") {
        const asset = resourceAssetUrls(state.draft.snapshot).find(item => item.sha256 === jobId && item.url.startsWith("/images/editorial/"));
        if (!asset) throw new Error("La imagen no pertenece al contenido en edición.");
        const bytes = await vault.getAsset(asset.sha256);
        const ext = asset.url.split(".").at(-1).toLowerCase();
        return value(new Blob([bytes], { type: "image/" + (["jpg", "jpeg"].includes(ext) ? "jpeg" : ext) }));
      }
      if (action === "import" && method === "GET") {
        if (!jobId) return value({ jobs: state.jobs });
        const job = getJob(state, jobId);
        if (operation === "original") {
          const item = job.items[Number(index)];
          if (!item?.original) throw new Error("No se encontró el archivo original.");
          return value(new Blob([await vault.getAsset(item.original)], { type: "application/octet-stream" }));
        }
        return value({ job });
      }
      requireEditing(state, data?.version, action);
      if (action === "undo-local" && method === "POST") {
        if (!state.previousEdit || state.previousEdit.version !== state.draft.version || pending(state.publication)) {
          throw new Error("La edición que quieres recuperar ya no está disponible.");
        }
        const previous = state.previousEdit.snapshot;
        return saved(changeDraft(state, previous, "draft.restored", "Revisión anterior del borrador"));
      }
      if (action === "publish" && method === "POST") {
        const { base, snapshot } = state.draft;
        const selected = state.staging ? projectEditorialSelection(base, snapshot, data?.pieces) : publishableSnapshot(snapshot, base);
        const issues = publicationIssues(selected, { allowPartialNonActive: state.staging, allowTestActivation: state.staging });
        if (issues.length) throw Object.assign(new Error("Revisa las piezas seleccionadas."), { details: issues.slice(0, 12) });
        if (sandbox) {
          state.publication = await sandbox.publish({ ...state.draft, snapshot: selected }, vault.getAsset, { partial: true });
        } else {
          if (local) throw new Error("Para ensayar la publicación local, abre la copia de pruebas del sitio.");
          if (!state.connection) throw new Error("Conecta GitHub desde Ajustes técnicos.");
          const { snapshot: _sent, ...publication } = await createGitHub(state.connection).prepare({
            base, snapshot: selected, readAsset: vault.getAsset, includeDrafts: state.staging,
          });
          state.publication = { ...publication, before: publication.main, state: "submitting", startedAt: new Date().toISOString() };
        }
        if (state.staging) {
          const pieces = pendingEditorialPieces(base, snapshot).filter(item => data.pieces.includes(item.id));
          state.publication.pages = releasePages(selected, pieces);
        }
        state.publication.intent = "manual";
        state.publicationSnapshot = selected;
        return saved(description(state));
      }
      if (action === "undo" && method === "POST") {
        if (sandbox) {
          state.publication = { ...await sandbox.undo(data.id), kind: "undo" };
          state.publicationSnapshot = state.draft.base;
        }
        else {
          if (local || !state.connection) throw new Error("Conecta GitHub para revertir una publicación.");
          const revision = state.revisions?.find(item => item.id === data.id && item.canUndo);
          if (!revision) throw new Error("Elige una actualización que figure en el historial.");
          const { snapshot: _sent, ...publication } = await createGitHub(state.connection).undo(revision, { includeDrafts: state.staging });
          state.publicationSnapshot = state.draft.base;
          state.publication = { ...publication, before: publication.main, kind: "undo", state: "submitting", intent: "manual", startedAt: new Date().toISOString() };
        }
        return saved(description(state));
      }
      if (action === "restore-import" && method === "POST") return saved(await recoverImport(state, data, vault));
      if (action === "change" && method === "POST") {
        const { action, data: fields } = data;
        if (action === "day.update" && fields.importJobId) {
          const assignments = [{ ...fields, item: fields.importItem, fragment: fields.importFragment }];
          return saved(await applied(state, getJob(state, fields.importJobId), { assignments }, vault));
        }
        return saved(edit(state, data));
      }
      if (action === "assets" && method === "POST") {
        const { bytes, ...format } = await prepareAsset(data, download);
        const checksum = await digest(bytes);
        await vault.putAsset(bytes, checksum);
        const asset = { ...format, sha256: checksum, id: crypto.randomUUID() };
        state.assets[asset.id] = asset;
        return saved({ asset });
      }
      if (action === "import" && method === "POST") {
        if (operation === "review") {
          const rows = await compareImport(state.draft.snapshot, getJob(state, jobId), data.assignments);
          return value({ rows: rows.map(({ key, label, fields }) => ({ key, label, fields })) });
        }
        if (operation === "apply") return saved(await applied(state, getJob(state, jobId), data, vault));
        const snapshot = state.draft.snapshot;
        const target = jobId === "adventech" ? data.target : data.has("target") ? JSON.parse(data.get("target")) : undefined;
        const elementLevel = { introduction: "quarter", quarter: "quarter", lesson: "week", day: "day" };
        if (target && (!["quarter", "week", "day"].includes(target.level) || !snapshot.quarters[target.quarterId] ||
          (target.element && elementLevel[target.element] !== target.level) ||
          target.level !== "quarter" && !snapshot.quarters[target.quarterId].lessons.some(lesson => lesson.id === target.lessonId &&
            (target.level !== "day" || lesson.days.some(day => day.id === target.dayId))))) {
          throw new Error("Selecciona la introducción, la lección completa o el día que quieras importar.");
        }
        const sources = jobId === "adventech" ? adventechLessonUrls(data).map(url => ({ name: url, url })) : importInputs(data, target);
        const attachments = data instanceof FormData ? data.getAll("readingImages").filter(file => file instanceof File && file.size) : [];
        const job = await buildJob(vault, sources, download, snapshot, target, readingImageCapture(attachments, vault));
        state.jobs = [job, ...state.jobs].slice(0, 30);
        return saved({ job });
      }
      throw new Error("El panel no reconoce esta operación.");
    });
  };
}
