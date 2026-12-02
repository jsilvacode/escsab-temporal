import { button, el, feedback } from "./dom.mjs";
import { siteImageSlots } from "../lib/site-images.mjs";
import { quarterCoverImage } from "../../src/data/siteAppearance.mjs";

export async function showEditorialPreview(ctx, { quarterId, lessonId, dayId, section, beliefSlug }) {
  if (!await ctx.saveEditing()) return;
  const draft = ctx.currentDraft();
  const source = draft?.snapshot.quarters[quarterId];
  if (!source) return;
  const quarter = structuredClone(source);
  const site = structuredClone(draft.snapshot.site);
  const objectUrls = [];
  const previews = new Map();
  let remainingImageBytes = 96 * 1024 * 1024;
  const attach = async (target, key, asset) => {
    if (!target || !asset) return;
    if (previews.has(asset.sha256)) {
      target[key] = previews.get(asset.sha256);
      return;
    }
    if (asset.sizeBytes > remainingImageBytes) return;
    try {
      const blob = await ctx.draftRequest("preview-image/" + asset.sha256);
      const url = URL.createObjectURL(blob);
      objectUrls.push(url);
      remainingImageBytes -= blob.size;
      previews.set(asset.sha256, url);
      target[key] = url;
    } catch {
      // A previously published image can live on the site rather than this browser.
    }
  };
  for (const { item, key } of siteImageSlots(site)) await attach(item, key, item[key + "Asset"]);
  await attach(quarter, "coverImage", quarter.coverImageAsset);
  await attach(quarter.introduction, "image", quarter.introduction?.imageAsset);
  const selected = quarter.lessons.find(lesson => lesson.id === lessonId);
  await attach(selected, "image", selected?.imageAsset);
  for (const day of selected?.days ?? []) await attach(day, "image", day.imageAsset);
  for (const lesson of quarter.lessons) {
    if (lesson === selected) continue;
    await attach(lesson, "image", lesson.imageAsset);
    for (const day of lesson.days) await attach(day, "image", day.imageAsset);
  }
  const readings = [
    ...(selected?.days ?? []), quarter.introduction,
    ...quarter.lessons.filter(lesson => lesson !== selected).flatMap(lesson => lesson.days),
  ];
  for (const image of readings.flatMap(reading => reading?.readingImages ?? [])) {
    await attach(image.asset, "url", image.asset);
  }

  const draftArticles = {};
  if (section !== "identidad") {
    const collections = [quarter.resources, ...quarter.lessons.flatMap(lesson => [
      lesson.resources, ...lesson.days.map(day => day.resources),
    ])];
    let remainingBytes = 96 * 1024 * 1024;
    const localPreviews = new Map();
    for (const resource of collections.flatMap(list => list ?? [])) {
      if (!resource.cmsManaged || !resource.sizeBytes || resource.sizeBytes > remainingBytes) continue;
      try {
        const blob = await ctx.draftRequest("preview-resource/" + resource.checksum);
        remainingBytes -= blob.size;
        if (resource.type === "article") {
          draftArticles[resource.url] = await blob.text();
          continue;
        }
        const url = URL.createObjectURL(blob);
        objectUrls.push(url);
        localPreviews.set(resource.url, url);
        resource.url = url;
      } catch {
        // Published assets remain available from their original public path.
      }
    }
    for (const lesson of quarter.lessons) {
      for (const day of lesson.days) {
        if (localPreviews.has(day.audio?.url)) day.audio.url = localPreviews.get(day.audio.url);
      }
    }
  }

  const { registry, quarters } = draft.snapshot;
  const archive = registry.quarters.slice().reverse().map(entry => {
    const summary = entry.id === quarter.id ? quarter : quarters[entry.id];
    return { id: entry.id, title: summary.title, dateRange: summary.dateRange, image: quarterCoverImage(summary),
      active: entry.catalog === registry.activeCatalog, draft: entry.status === "draft" };
  });
  const opener = document.activeElement;
  const iframe = el("iframe", {
    src: "/vista-editorial/", title: "Página del lector con el borrador", referrerpolicy: "no-referrer",
  });
  const status = el("div", { class: "preview-status" }, feedback("Abriendo la página con el borrador…"));
  const dialog = el("dialog", { class: "editorial-preview", "aria-labelledby": "editorial-preview-title" },
    el("header", { class: "dialog-head" },
      el("div", {}, el("h2", { id: "editorial-preview-title" }, "Vista previa privada"),
        el("p", { class: "muted small" }, "Guardado en este navegador")),
      el("div", { class: "row" },
        button("Vista móvil", { appearance: "secondary small", "aria-pressed": "false", onClick: event => {
          const mobile = dialog.classList.toggle("preview-mobile");
          event.currentTarget.setAttribute("aria-pressed", String(mobile));
        } }),
        button("Volver a editar", { autofocus: true, onClick: () => dialog.close() }))),
    status, iframe);
  function receive(event) {
    if (event.origin !== location.origin || event.source !== iframe.contentWindow) return;
    if (event.data?.type === "escuela:preview-ready") {
      iframe.contentWindow.postMessage({ type: "escuela:preview", quarter, lessonId, dayId, section, beliefSlug, draftArticles, site, archive }, location.origin);
    }
    if (event.data?.type === "escuela:preview-opened") {
      clearTimeout(waiting);
      status.hidden = true;
    }
  }
  const waiting = setTimeout(() => {
    status.replaceChildren(feedback("No pudimos abrir la vista previa. Cierra esta ventana e inténtalo de nuevo.", "warn"));
  }, 9000);
  window.addEventListener("message", receive);
  dialog.addEventListener("close", () => {
    window.removeEventListener("message", receive);
    clearTimeout(waiting);
    for (const url of objectUrls) URL.revokeObjectURL(url);
    dialog.remove();
    opener?.focus();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
