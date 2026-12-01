import { button, el, feedback } from "./dom.mjs";

export async function showEditorialPreview(ctx, { quarterId, lessonId, dayId, section }) {
  if (!await ctx.saveEditing()) return;
  const draft = ctx.currentDraft();
  const source = draft?.snapshot.quarters[quarterId];
  if (!source) return;
  const quarter = structuredClone(source);
  const site = section === "apariencia" ? draft.snapshot.site : undefined;
  const objectUrls = [];
  const attach = async (target, key, asset) => {
    if (!asset) return;
    try {
      const blob = await ctx.draftRequest("preview-image/" + asset.sha256);
      const url = URL.createObjectURL(blob);
      objectUrls.push(url);
      target[key] = url;
    } catch {
      // A previously published image can live on the site rather than this browser.
    }
  };
  await Promise.all([
    attach(quarter, "coverImage", quarter.coverImageAsset),
    attach(quarter.introduction, "image", quarter.introduction?.imageAsset),
    ...quarter.lessons.map(lesson => attach(lesson, "image", lesson.imageAsset)),
  ]);

  const selected = quarter.lessons.find(lesson => lesson.id === lessonId);
  const readings = [
    ...(selected?.days ?? []), quarter.introduction,
    ...quarter.lessons.filter(lesson => lesson !== selected).flatMap(lesson => lesson.days),
  ];
  let remainingImageBytes = 96 * 1024 * 1024;
  const previews = new Map();
  for (const image of readings.flatMap(reading => reading?.readingImages ?? [])) {
    const asset = image.asset;
    if (!asset) continue;
    if (!previews.has(asset.sha256) && asset.sizeBytes <= remainingImageBytes) {
      await attach(asset, "url", asset);
      if (asset.url.startsWith("blob:")) remainingImageBytes -= asset.sizeBytes;
      previews.set(asset.sha256, asset.url);
    }
    if (previews.has(asset.sha256)) asset.url = previews.get(asset.sha256);
  }

  const draftArticles = {};
  if (section === "biblioteca" || lessonId) {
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
      iframe.contentWindow.postMessage({ type: "escuela:preview", quarter, lessonId, dayId, section, draftArticles, site }, location.origin);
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
