import { randomUUID } from "node:crypto";
import { readdir, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyDueActivation, chileDate, listQuarters, loadSnapshot, publicationIssues, resourceAssetUrls, snapshotFiles, snapshotFromDocuments } from "./lib/catalog.mjs";
import { HttpError, json, readForm, readJson, requireCondition } from "./lib/http.mjs";
import { downloadImportSource } from "./lib/ingest-remote.mjs";
import { publicCatalog } from "./lib/public-catalog.mjs";
import { mergeEditorialSnapshot, publishableSnapshot } from "./lib/publication-model.mjs";
import { reverseEditorialPublication } from "./lib/editorial-selection.mjs";
import { buildEditorialSite, sendPreviewFile, snapshotDigest } from "./lib/releases.mjs";
import { sha256 } from "./lib/store.mjs";
import { editorialSourceRules, scanIndexes } from "./sync-indexes.mjs";

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const revisionId = () => randomUUID();
const maxPublication = 128 * 1024 * 1024;
const scopeId = /^[a-f0-9-]{36}$/;
const shaPattern = /^sha256:[a-f0-9]{64}$/;
const maxRevisions = 20;

export async function createSandbox({ root = project, dataDir = join(root, "artifacts", "cms-sandbox"),
  now = () => new Date(), build = buildEditorialSite, download = downloadImportSource, autoTick = true } = {}) {
  root = await realpath(root);
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  dataDir = await realpath(dataDir);
  const assets = join(dataDir, "archivos");
  await mkdir(assets, { recursive: true });
  const stateFile = join(dataDir, "versiones.json");
  const scanFile = join(dataDir, "ultima-revision.json");
  const original = loadSnapshot(root);
  let versions;
  try {
    versions = JSON.parse(await readFile(stateFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    versions = [{ id: revisionId(), at: now().toISOString(), label: "Copia inicial", snapshot: publicCatalog(original) }];
  }
  let dist, origin, work, interval;
  let activationRetry;
  let lastScan;
  try { lastScan = JSON.parse(await readFile(scanFile, "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const releases = new Map();
  const latest = () => versions[0];
  const versionFor = id => versions.find(version => version.id === id);
  const stamp = () => now().toISOString();
  const history = () => versions.map(({ id, at, label, parent }) => ({ id, at, label, canUndo: Boolean(versionFor(parent)) }));
  const config = JSON.parse(await readFile(join(root, "vercel.json"), "utf8"));
  const adminHeaders = config.headers.find(rule => rule.source.startsWith("/admin("))?.headers ?? [];
  const previewHeaders = config.headers.find(rule => rule.source.startsWith("/vista-editorial("))?.headers ?? [];

  function assetPath(checksum) {
    requireCondition(shaPattern.test(checksum), 422, "La huella del archivo no es válida.");
    return join(assets, checksum.slice(7));
  }

  async function buildVersion(version, nextVersions) {
    const staging = await mkdtemp(join(dataDir, "generar-"));
    const workspace = join(staging, "site");
    const output = join(dataDir, "sitio-" + revisionId());
    try {
      await build({ root, workspace, original, snapshot: version.snapshot, revision: version.id,
        readAsset: checksum => readFile(assetPath(checksum)), previewDrafts: true });
      await rename(join(workspace, "dist"), output);
      const stateTemp = join(staging, "versiones.json");
      await writeFile(stateTemp, JSON.stringify(nextVersions), { mode: 0o600 });
      await rename(stateTemp, stateFile);
      dist = output;
      versions = nextVersions;
    } catch (error) {
      await rm(output, { recursive: true, force: true });
      throw error;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
    await Promise.all((await readdir(dataDir)).filter(name => name.startsWith("sitio-") &&
      scopeId.test(name.slice(6)) && join(dataDir, name) !== dist)
      .map(name => rm(join(dataDir, name), { recursive: true, force: true }))).catch(console.warn);
  }

  function newVersion(snapshot, label) {
    const issues = publicationIssues(snapshot, { allowPartialNonActive: true, allowTestActivation: true });
    requireCondition(!issues.length, 422, issues[0]);
    requireCondition(snapshotDigest(snapshot) !== snapshotDigest(latest().snapshot), 409,
      "No hay cambios publicados. Los trimestres en preparación siguen en el borrador.");
    return { id: revisionId(), at: stamp(), label, parent: latest().id, snapshot };
  }

  function start(snapshot, label) {
    requireCondition(!work, 409, "Espera a que termine la publicación local en curso.");
    const version = newVersion(snapshot, label);
    const release = { candidate: version.id, state: "validating" };
    releases.set(version.id, release);
    if (releases.size > maxRevisions) releases.delete(releases.keys().next().value);
    work = buildVersion(version, [version, ...versions].slice(0, maxRevisions)).then(() => {
      release.state = "published";
      activationRetry = undefined;
    }).catch(error => {
      release.state = "failed";
      release.error = String(error.message).slice(-2500);
      if (label === "Activación programada") {
        activationRetry = { version: latest().id, after: now().valueOf() + 5 * 60_000 };
        console.warn("No se pudo activar el trimestre programado:", release.error);
      }
    }).finally(() => { work = null; });
    return { ...release };
  }

  async function reviewSources(options = {}) {
    requireCondition(!work, 409, "Espera a que termine la operación local en curso.");
    const base = latest().snapshot;
    const messages = [];
    work = (async () => {
      const { snapshot, files } = await scanIndexes(base, { ...options, download, now, report: text => messages.push(text) });
      const changed = snapshot !== base;
      if (changed) {
        const version = newVersion(snapshot, "Actualización de recursos");
        for (const bytes of files.values()) await writeFile(assetPath(sha256(bytes)), bytes);
        await buildVersion(version, [version, ...versions].slice(0, maxRevisions));
      }
      return { changed, messages: messages.slice(0, 12) };
    })();
    try { return await work; }
    finally { work = null; }
  }

  async function tick() {
    if (work || !dist) return;
    const current = now();
    const waitingToRetry = activationRetry?.version === latest().id && current.valueOf() < activationRetry.after;
    const snapshot = waitingToRetry ? null : applyDueActivation(latest().snapshot, current, { allowTestActivation: true });
    if (snapshot) {
      start(snapshot, "Activación programada");
      await work;
      return;
    }
    const live = latest().snapshot;
    const automatic = live.registry.quarters.filter(quarter => quarter.status !== "archived").flatMap(({ id }) =>
      Object.entries(live.quarters[id].resourceAutomation?.sourceIndexes ?? {})
        .filter(([, source]) => source.mode !== "manual").map(([kind, source]) => [id, kind, source.url]));
    automatic.push(...editorialSourceRules(live).map(([quarter, source]) =>
      [quarter.id, source.id, source.url, source.scope, source.extraHosts]));
    if (!automatic.length) return;
    const fingerprint = sha256(JSON.stringify(automatic));
    if (lastScan?.fingerprint === fingerprint && now().valueOf() - lastScan.at < 7 * 86_400_000) return;
    lastScan = { fingerprint, at: now().valueOf() };
    try {
      await reviewSources();
    } finally {
      await writeFile(scanFile, JSON.stringify(lastScan));
    }
  }

  const server = createServer({ requestTimeout: 40_000, headersTimeout: 8_000 }, (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Robots-Tag", "noindex, nofollow");
    Promise.resolve().then(async () => {
      requireCondition(origin && request.headers.host === new URL(origin).host && request.url?.startsWith("/") &&
        !request.url.startsWith("//") && !request.url.includes("\\"), 421, "Usa la dirección de la copia local.");
      const url = new URL(request.url, origin);
      const path = url.pathname;
      if (path === "/admin" || path.startsWith("/admin/")) {
        for (const { key, value } of adminHeaders) {
          response.setHeader(key, key === "Content-Security-Policy" ? value.replace(/connect-src [^;]+/, "connect-src 'self'") : value);
        }
      }
      if (path === "/vista-editorial" || path.startsWith("/vista-editorial/")) {
        for (const { key, value } of previewHeaders) response.setHeader(key, value);
      }
      if (!path.startsWith("/admin/sandbox/")) {
        requireCondition(["GET", "HEAD"].includes(request.method), 405, "Método no permitido.");
        requireCondition(dist, 503, "La copia local se está preparando.");
        return sendPreviewFile(request, response, dist, path);
      }
      if (path === "/admin/sandbox/history" && request.method === "GET") {
        const snapshot = latest().snapshot;
        const quarters = listQuarters(snapshot);
        return json(response, 200, { history: history(), live: { quarters,
          activeQuarterId: quarters.find(quarter => quarter.active)?.id, schedule: snapshot.registry.scheduledActivation } });
      }
      if (path === "/admin/sandbox/status" && request.method === "GET") {
        const id = url.searchParams.get("id");
        return json(response, 200, releases.get(id) ?? (versionFor(id) ? { state: "published" }
          : { state: "failed", error: "Se interrumpió la publicación local. Puedes intentarla de nuevo." }));
      }
      requireCondition(request.method === "POST" && request.headers.origin === origin &&
        request.headers["x-cms-sandbox"] === "1", 403, "Abre esta operación desde el panel local.");
      if (path === "/admin/sandbox/source") {
        const { source, maxBytes, allowMissing, allowedHosts } = await readJson(request, 4096);
        let host;
        try { host = new URL(source).hostname; } catch { throw new HttpError(422, "Ingresa un enlace HTTPS válido."); }
        const allowed = new Set([host, ...Object.values(latest().snapshot.quarters)
          .flatMap(quarter => quarter.resourceAutomation?.allowedSourceHosts ?? [])]);
        try {
          const hosts = Array.isArray(allowedHosts) && allowedHosts.length <= 64 ? allowedHosts : allowed;
          const limit = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? Math.min(maxBytes, 32 * 1024 * 1024) : 32 * 1024 * 1024;
          const result = await download(source, { allowedHosts: hosts, maxBytes: limit, allowMissing: allowMissing === true });
          if (result.missing) return json(response, 200, { missing: true });
          response.writeHead(200, { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment",
            "X-CMS-Source-Type": encodeURIComponent(result.contentType), "X-CMS-Source-URL": encodeURIComponent(result.url.href) });
          response.end(result.bytes);
          return;
        } catch (error) {
          throw new HttpError(422, error.message);
        }
      }
      if (path === "/admin/sandbox/scan") {
        const { quarterId, type, url } = await readJson(request, 4096);
        const snapshot = latest().snapshot;
        requireCondition(["audio", "ppt"].includes(type) && snapshot.registry.quarters.some(entry =>
          entry.id === quarterId && entry.status === "published") &&
          snapshot.quarters[quarterId].resourceAutomation?.sourceIndexes?.[type]?.url === url,
        409, "Guarda la fuente y publícala en la copia antes de revisarla.");
        return json(response, 200, await reviewSources({ quarterId, kind: type, manual: true }));
      }
      if (path === "/admin/sandbox/publish") {
        const form = await readForm(request, maxPublication);
        const base = versionFor(String(form.get("base") ?? ""));
        requireCondition(base, 409, "La versión base ya no está disponible. Abre de nuevo el panel.");
        let edited;
        try {
          const files = snapshotFiles(JSON.parse(form.get("snapshot")));
          edited = snapshotFromDocuments(path => JSON.parse(files.get(path)));
        } catch (error) {
          throw new HttpError(422, "El borrador no tiene un catálogo válido: " + error.message);
        }
        const live = latest();
        const editorial = form.get("partial") === "1" ? edited : publishableSnapshot(edited, base.snapshot);
        const next = mergeEditorialSnapshot(base.snapshot, editorial, live.snapshot);
        const expected = new Set(resourceAssetUrls(next).map(item => item.sha256));
        for (const asset of form.getAll("asset")) {
          requireCondition(asset instanceof File && asset.size > 0 && asset.size <= 32 * 1024 * 1024 &&
            expected.has(asset.name), 422, "Se recibió un archivo ajeno al borrador.");
          const bytes = Buffer.from(await asset.arrayBuffer());
          requireCondition(sha256(bytes) === asset.name, 422, "El archivo cambió antes de publicar.");
          await writeFile(assetPath(asset.name), bytes);
        }
        requireCondition(live.id === latest().id, 409, "La copia cambió mientras se preparaba la publicación. Vuelve a intentar.");
        return json(response, 202, start(next, "Publicación editorial"));
      }
      if (path === "/admin/sandbox/undo") {
        const { id } = await readJson(request, 4096);
        const version = versionFor(id);
        const before = versionFor(version?.parent);
        requireCondition(before, 404, "El historial ya no conserva la versión anterior.");
        const live = latest().snapshot;
        const next = reverseEditorialPublication(before.snapshot, version.snapshot, live);
        const schedule = next.registry.scheduledActivation;
        if (schedule?.date <= chileDate(now()) && JSON.stringify(schedule) !== JSON.stringify(live.registry.scheduledActivation)) {
          delete next.registry.scheduledActivation;
        }
        return json(response, 202, start(next, "Reversión de " + version.label.toLowerCase()));
      }
      throw new HttpError(404, "Operación desconocida.");
    }).catch(error => {
      if (response.headersSent) return response.destroy();
      json(response, error.status ?? 422, { error: error.message, details: error.details });
    });
  });

  return {
    tick, async listen(port = 4386) {
      await new Promise((resolve, reject) => {
        server.once("error", reject).listen(port, "127.0.0.1", () => {
          server.removeListener("error", reject);
          resolve();
        });
      });
      origin = "http://127.0.0.1:" + server.address().port;
      try { await buildVersion(latest(), versions); }
      catch (error) { server.close(); throw error; }
      if (autoTick) {
        interval = setInterval(() => void tick().catch(console.error), 10_000);
        interval.unref();
      }
      return origin;
    },
    async close() {
      clearInterval(interval);
      if (origin) await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
      if (work) await work;
    },
  };
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.CMS_SANDBOX_PORT ?? 4386);
  requireCondition(Number.isInteger(port) && port > 0 && port < 65536, 400, "Indica un puerto válido.");
  const sandbox = await createSandbox();
  console.log("Preparando la copia local de Escuela Sabática…");
  const origin = await sandbox.listen(port);
  console.log("Sitio de prueba " + origin + "/");
  console.log("CMS de prueba " + origin + "/admin/");
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, async () => {
    await sandbox.close();
    process.exit(0);
  });
}
