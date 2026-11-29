import { findBibleReferenceMatches } from "../../src/lib/bibleReferenceParser.ts";
import { applyChange, chileDate, listQuarters, publicationIssues } from "../lib/catalog-model.mjs";
import { adventechLessonUrls, lessonIndexLinks } from "../lib/ingest-text.mjs";
import { assignImportedFragment, importDestination, referenceLabels } from "../lib/lesson-import.mjs";
import { editorialResourcePath, mergeEditorialSnapshot, publishableSnapshot } from "../lib/publication-model.mjs";
import { githubClient } from "./github.mjs";
import { analyzeSource, downloadSource, prepareAsset, publicSource } from "./import.mjs";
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
    issues: publicationIssues(state.draft.snapshot, { allowPartialNonActive: state.staging }),
    history: state.history, release: state.publication,
  };
}

function changeDraft(state, snapshot, action, comment) {
  state.draft.snapshot = snapshot;
  state.draft.version++;
  state.draft.updatedAt = iso();
  state.history = [{ action, comment, actor: user.username, createdAt: state.draft.updatedAt }, ...state.history].slice(0, 60);
  return description(state);
}

function requireEditing(state, version, action) {
  if (pending(state.publication) && (!state.staging || ["publish", "undo"].includes(action))) {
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
    const context = [destination.lessonId, destination.dayId];
    if (target.level === "day") context.push(merged.suggestedLessonNumber, merged.suggestedDayId, merged.suggestedDate);
    const key = context.join("/");
    const earlier = grouped.get(key);
    if (earlier) {
      earlier.text += "\n\n" + fragment.text;
      earlier.referenceSuggestions = referenceLabels(earlier.text);
      return [];
    }
    merged.destination = destination;
    grouped.set(key, merged);
    return [merged];
  });
}

async function buildJob(vault, sources, download, snapshot, target) {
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
      const result = await analyzeSource(prepared, remember);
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

function applied(state, job, assignments) {
  if (!Array.isArray(assignments) || !assignments.length || assignments.length > 105) throw new Error("Selecciona los fragmentos que quieres guardar.");
  const targets = new Set();
  let snapshot = state.draft.snapshot;
  for (const assignment of assignments) {
    const key = assignment.contentType === "quarter-introduction"
      ? assignment.quarterId + "/introduction"
      : [assignment.quarterId, assignment.lessonId, assignment.dayId].join("/");
    if (targets.has(key)) throw new Error("Asigna un solo fragmento a cada destino.");
    targets.add(key);
    snapshot = assignImportedFragment(snapshot, job, assignment);
  }
  return changeDraft(state, snapshot, "import.applied", assignments.length + " día(s)");
}

function edit(state, { action, data }) {
  let snapshot = state.draft.snapshot;
  if (action === "day.update" && data.importJobId) {
    snapshot = assignImportedFragment(snapshot, getJob(state, data.importJobId), {
      ...data, item: data.importItem, fragment: data.importFragment,
    });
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
    const { coverImageAsset: _coverAsset, ...fields } = data;
    if (data.introduction) {
      const { imageAssetId, imageAsset: _imageAsset, ...introduction } = data.introduction;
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
    const { contentSource: _source, ...fields } = data;
    snapshot = applyChange(snapshot, action, fields);
  }
  return changeDraft(state, snapshot, action, [data.quarterId, data.lessonId, data.dayId].filter(Boolean).join(" · "));
}

function finishPublication(state, deployed) {
  const { draft, publication } = state;
  try {
    if (state.staging) {
      const candidate = state.publicationSnapshot ?? draft.snapshot;
      draft.snapshot = mergeEditorialSnapshot(candidate, draft.snapshot, deployed.snapshot);
    } else {
      const mergeBase = publication.kind === "undo" ? draft.base : publishableSnapshot(draft.snapshot, draft.base);
      draft.snapshot = mergeEditorialSnapshot(mergeBase, draft.snapshot, deployed.snapshot);
    }
    draft.base = deployed.snapshot;
    draft.commit = deployed.commit;
    draft.version++;
    draft.updatedAt = iso();
  } catch {
    publication.error = "El sitio se actualizó. Los cambios guardados que coinciden con esa versión se conservaron en tu borrador para revisarlos.";
  }
  publication.state = "published";
  publication.finishedAt = iso();
  state.publicationSnapshot = null;
}

async function checkPublication(state, sandbox) {
  const publication = state.publication;
  if (!pending(publication)) return value(description(state));
  try {
    if (sandbox) {
      const phase = await sandbox.status(publication.candidate);
      const deployed = phase.state === "published" ? await deployedCatalog() : null;
      Object.assign(publication, { error: null }, phase);
      if (deployed) finishPublication(state, deployed);
      return saved(description(state));
    }
    const github = githubClient(state.connection);
    if (publication.state === "submitting") {
      await github.submit(publication);
      publication.state = "validating";
      publication.error = null;
      return saved(description(state));
    }
    const phase = await github.check(publication);
    Object.assign(publication, phase, { error: null });
    if (phase.state === "deploying") {
      const deployed = await deployedCatalog();
      if (await github.includes(deployed.commit ?? "", publication.candidate)) {
        finishPublication(state, deployed);
        const revision = { id: publication.candidate, before: publication.before, at: publication.finishedAt,
          label: publication.kind === "undo" ? "Reversión editorial" : "Publicación editorial", canUndo: Boolean(publication.before) };
        state.revisions = [revision, ...(state.revisions ?? [])].slice(0, 20);
      }
    }
    if (phase.state === "validating" && !phase.log && Date.now() - Date.parse(publication.queuedAt) > 15 * 60_000) {
      publication.state = "failed";
      publication.error = "GitHub aún no inició la validación. Reintenta desde el panel.";
    }
  } catch (error) {
    publication.error = error.message;
    if (publication.state === "submitting" && [401, 403, 404, 409, 422].includes(error.status)) publication.state = "failed";
  }
  return saved(description(state));
}

export async function createBrowserRequest() {
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
  const isSandbox = document.documentElement.hasAttribute("data-cms-sandbox");
  const isStaging = document.documentElement.hasAttribute("data-cms-staging");
  if (isSandbox && !local) throw new Error("La copia de pruebas debe abrirse en la dirección local de este equipo.");
  const sandbox = isSandbox ? sandboxClient() : null;
  const download = sandbox?.download ?? downloadSource;
  const vault = await openVault();
  let lastSiteCheck = 0;

  async function updateBase(state) {
    if (pending(state.publication) || !sandbox && Date.now() - lastSiteCheck < 15_000) return false;
    lastSiteCheck = Date.now();
    try {
      if (sandbox && (await sandbox.history()).history[0]?.id === state.draft.commit) return false;
      const { snapshot, commit } = await deployedCatalog();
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
      const initial = setup ? initialState(await deployedCatalog()) : null;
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
    if (sandbox && path === "source/scan" && method === "POST") return sandbox.review(data);
      return vault.transact(async state => {
      state.staging = isStaging;
      if (!Object.hasOwn(state, "publicationSnapshot")) state.publicationSnapshot = null;
      if (path === "dashboard" && method === "GET") {
        const { base } = state.draft;
        const quarters = listQuarters(base);
        const sandboxState = sandbox ? await sandbox.history() : null;
        return value({ user, capabilities: { ...capabilities, sandbox: isSandbox, staging: isStaging }, connected: isSandbox || !local && Boolean(state.connection),
          revisions: sandboxState?.history ?? state.revisions ?? [], drafts: [heading(state)],
          live: { today: chileDate(), ...(sandboxState?.live ?? { quarters, activeQuarterId: quarters.find(quarter => quarter.active)?.id,
            schedule: base.registry.scheduledActivation }) } });
      }
      if (path === "publication/connect" && method === "POST") {
        if (local) throw new Error("Para ensayar la publicación local, abre la copia de pruebas del sitio.");
        const token = String(data.token ?? "").trim();
        if (!/^github_pat_[A-Za-z0-9_]{30,240}$/.test(token)) throw new Error("Pega el acceso de tipo fine-grained que te entregó GitHub.");
        await githubClient(token).validate();
        state.connection = token;
        return saved({ connected: true });
      }
      const [, id, action, jobId, operation, index] = path.split("/");
      if (!path.startsWith("drafts/") || id !== working) throw new Error("El panel no reconoce esta operación.");
      if (!action && method === "GET") {
        const updated = await updateBase(state);
        return (updated ? saved : value)(description(state));
      }
      if (action === "check" && method === "POST") return checkPublication(state, sandbox);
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
      if (action === "publish" && method === "POST") {
        if (sandbox) {
          state.publication = await sandbox.publish(state.draft, vault.getAsset);
          state.publicationSnapshot = structuredClone(state.draft.snapshot);
          return saved(description(state));
        }
        if (local) throw new Error("Para publicar en local, abre la copia de pruebas del sitio.");
        if (!state.connection) throw new Error("Conecta GitHub por primera vez para publicar.");
        const publication = await githubClient(state.connection).prepare({
          base: state.draft.base, snapshot: state.draft.snapshot, readAsset: vault.getAsset, includeDrafts: state.staging,
        });
        state.publicationSnapshot = publication.snapshot;
        delete publication.snapshot;
        state.publication = { ...publication, before: publication.main, state: "submitting" };
        return saved(description(state));
      }
      if (action === "undo" && method === "POST") {
        if (sandbox) {
          state.publication = { ...await sandbox.undo(data.id), kind: "undo" };
          state.publicationSnapshot = structuredClone(state.draft.snapshot);
        }
        else {
          if (local || !state.connection) throw new Error("Conecta GitHub para revertir una publicación.");
          const revision = state.revisions?.find(item => item.id === data.id && item.canUndo);
          if (!revision) throw new Error("Elige una actualización que figure en el historial.");
          const publication = await githubClient(state.connection).undo(revision, { includeDrafts: state.staging });
          state.publicationSnapshot = publication.snapshot;
          delete publication.snapshot;
          state.publication = { ...publication, before: publication.main, kind: "undo", state: "submitting" };
        }
        return saved(description(state));
      }
      if (action === "change" && method === "POST") return saved(edit(state, data));
      if (action === "assets" && method === "POST") {
        const { bytes, ...format } = await prepareAsset(data, download);
        const checksum = await digest(bytes);
        await vault.putAsset(bytes, checksum);
        const asset = { ...format, sha256: checksum, id: crypto.randomUUID() };
        state.assets[asset.id] = asset;
        return saved({ asset });
      }
      if (action === "import" && method === "POST") {
        if (operation === "apply") return saved(applied(state, getJob(state, jobId), data.assignments));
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
        const job = await buildJob(vault, sources, download, snapshot, target);
        state.jobs = [job, ...state.jobs].slice(0, 30);
        return saved({ job });
      }
      throw new Error("El panel no reconoce esta operación.");
    });
  };
}
