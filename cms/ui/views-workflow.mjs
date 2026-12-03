import { openContextImport } from "./context-import.mjs";
import { reviewSourcesPanel } from "./review-sources.mjs";
import {
  actionLink, area, bindForm, button, card, checkbox, confirmDialog, el, empty, feedback, field, formattedDate, icon, input,
  readingPreview, referencesList, roleLabel, select, setFeedback, status, table,
} from "./dom.mjs";
import { catalogTarget, lessonLabel, quarterLabel, quarterResources, readings, resourceForm, watchCatalog } from "./views-content.mjs";
import { automaticImportAssignments } from "../lib/lesson-import.mjs";

const samePath = value => typeof value === "string" && value.startsWith("/admin/") && !value.startsWith("//") && !value.includes("\\") ? value : "";
const busyJobs = new Set(["queued", "running", "processing", "building"]);
const changedStates = { changed: "Cambios detectados", unchanged: "Sin cambios", skipped: "Omitido", available: "Disponible" };

function jobStatus(value) {
  return status(value, changedStates[value]);
}

function messageButton(label, handler, { appearance = "secondary", ...options } = {}) {
  return button(label, {
    appearance, ...options, onClick: async event => {
      const control = event.currentTarget;
      control.disabled = true;
      try {
        await handler();
      } catch (error) {
        const errors = document.querySelector(".flash");
        if (errors) setFeedback(errors, error);
      } finally {
        control.disabled = false;
      }
    },
  });
}

export function importView(ctx) {
  const jobs = el("div", { class: "stack-compact", "aria-live": "polite" }, el("p", { class: "muted" }, "Cargando importaciones…"));
  const detail = el("div", { class: "stack" });
  const history = el("details", { class: "card disclosure" },
    el("summary", {}, "Historial y revisión manual"),
    el("div", { class: "stack" }, card("Importaciones anteriores", jobs, {
      action: messageButton("Actualizar", loadJobs, { appearance: "secondary small" }),
    }), detail));
  let refreshTimer;
  let detailRequest = 0;
  let activeJobId = null;
  const setJob = async id => {
    activeJobId = id;
    ctx.selection.jobId = id;
    const attempt = ++detailRequest;
    detail.replaceChildren(el("p", { class: "muted" }, "Cargando material…"));
    try {
      const { job } = await ctx.draftRequest("import/" + encodeURIComponent(id));
      if (!detail.isConnected || detailRequest !== attempt) return;
      detail.replaceChildren(importDetail(ctx, job));
    } catch (error) {
      if (detail.isConnected && detailRequest === attempt) setFeedback(detail, error);
    }
  };
  async function loadJobs() {
    clearTimeout(refreshTimer);
    try {
      const { jobs: items = [] } = await ctx.draftRequest("import");
      if (!jobs.isConnected) return;
      jobs.replaceChildren(items.length ? el("ul", { class: "list" }, items.map(job => {
        const name = job.name || job.title || job.items?.map(item => item.name).filter(Boolean).join(", ") || "Importación";
        return el("li", { class: "row row-between" },
          el("div", { class: "item-text" }, el("strong", {}, name),
            el("span", { class: "muted small" }, formattedDate(job.createdAt))),
          el("div", { class: "row" }, jobStatus(job.status),
            ctx.canEdit && ["partial", "failed"].includes(job.status) && job.items.some(item => item.hasOriginal && item.status === "failed")
              ? messageButton("Reintentar", async () => {
                const { job: retry } = await ctx.draftRequest("import/" + encodeURIComponent(job.id) + "/retry", { method: "POST" });
                await setJob(retry.id);
                await loadJobs();
              }, { appearance: "secondary small" }) : null,
            button("Abrir", { appearance: "secondary small", onClick: () => setJob(job.id) })));
      })) : empty("Aún no hay fuentes importadas en este borrador."));
      const active = items.find(job => job.id === activeJobId);
      if (active && detail.dataset.lastStatus !== active.status) {
        detail.dataset.lastStatus = active.status;
        await setJob(active.id);
      }
      if (items.some(job => busyJobs.has(job.status))) {
        refreshTimer = setTimeout(() => { if (jobs.isConnected) void loadJobs(); }, 3500);
      }
    } catch (error) {
      if (jobs.isConnected) setFeedback(jobs, error);
    }
  }
  async function finishImport(job, messages) {
    let completed = job;
    for (let attempt = 0; busyJobs.has(completed.status) && attempt < 180; attempt++) {
      messages.replaceChildren(feedback("Analizando el archivo y separando sus secciones…"));
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (!messages.isConnected) return completed;
      ({ job: completed } = await ctx.draftRequest("import/" + encodeURIComponent(job.id)));
    }
    return completed;
  }
  const content = el("div", { class: "stack" },
    ctx.canEdit ? newImport(ctx, async (job, selection, messages) => {
      const completed = await finishImport(job, messages);
      if (busyJobs.has(completed.status)) {
        history.open = true;
        await setJob(completed.id);
        await loadJobs();
        messages.replaceChildren(feedback("El análisis sigue en curso. Puedes consultar su estado en el historial.", "warn"));
        return;
      }
      if (ctx.capabilities.browser && ["lesson", "introduction"].includes(selection.element)) {
        const quarter = ctx.currentDraft().snapshot.quarters[selection.quarterId];
        const lesson = quarter?.lessons.find(item => item.id === selection.lessonId);
        if (quarter) {
          messages.replaceChildren();
          await openContextImport(ctx, quarter, lesson, { analyzed: completed });
          return;
        }
      }
      const automatic = automaticImportAssignments(completed, selection, ctx.draft.snapshot);
      if (automatic.ready) {
        await ctx.draftRequest("import/" + encodeURIComponent(completed.id) + "/apply", {
          method: "POST", data: { version: ctx.draft.version, assignments: automatic.assignments },
        });
        Object.assign(ctx.selection, {
          year: selection.year, quarterId: selection.quarterId,
          section: selection.element === "lesson" ? "lecciones" : "introduccion",
          ...(selection.element === "lesson" ? { lessonId: selection.lessonId, dayId: "sabado" } : {}),
        });
        ctx.selection.jobId = null;
        await ctx.refreshDraft(false);
        const lesson = ctx.draft.snapshot.quarters[selection.quarterId]?.lessons.find(item => item.id === selection.lessonId);
        ctx.navigate("lecciones", {
          message: selection.element === "lesson"
            ? `Lección ${lesson?.number ?? ""} guardada. El CMS asignó los siete días. Puedes revisar cada uno en Lecciones.`
            : "Introducción del trimestre guardada. Ya puedes verla y editarla en Lecciones.",
        });
        return;
      }
      history.open = true;
      await setJob(completed.id);
      await loadJobs();
      messages.replaceChildren(feedback(automatic.reason + " El resultado quedó disponible en el historial para revisarlo.", "warn"));
    }) : null,
    history);
  queueMicrotask(async () => {
    if (ctx.selection.jobId) {
      history.open = true;
      await setJob(ctx.selection.jobId);
    }
    await loadJobs();
  });
  return ctx.page("Importar contenido", "Elige Introducción o Lección completa. Si reconoce la estructura, el CMS guarda el contenido y abre el destino automáticamente.", content);
}

function newImport(ctx, onJob) {
  const importLevels = [["introduction", "Introducción del trimestre"], ["week", "Lección completa"]];
  const initialLevel = importLevels.some(([value]) => value === ctx.selection.importLevel)
    ? ctx.selection.importLevel : "introduction";
  const scope = select("importLevel", importLevels, initialLevel);
  const destination = catalogTarget(ctx, { lessons: true });
  const fileInput = input("files", "", {
    type: "file", accept: ".pdf,.html,.htm,.md,.markdown,.txt",
  });
  const submit = button("Importar y guardar", { type: "submit", lead: "import" });
  function showDestination() {
    destination.lesson.closest("label").hidden = scope.value !== "week";
  }
  scope.addEventListener("change", showDestination);
  showDestination();
  const fields = el("div", { class: "stack-compact" },
    field("Archivo de origen", fileInput, { help: "Para una lección, carga el HTML completo. El CMS separa y guarda los siete días automáticamente. Solo pedirá revisión si no reconoce la estructura." }),
    field("URL de origen", area("urls", ctx.selection.importUrl ?? "", { rows: "2", placeholder: "Un enlace HTTPS por línea" }),
      { help: ctx.capabilities.browser ? "Si la página limita el acceso, sube el archivo guardado en tu equipo."
        : "Se detecta el contenido. Para habilitar un dominio, usa Fuentes y horarios." }),
    ctx.capabilities.browser ? checkbox("index", "Buscar documentos en esta página") : null,
    field("Texto o Markdown pegado", area("text", "", { rows: "3" })));
  const form = bindForm(el("form", { class: "stack", enctype: "multipart/form-data" },
    [field("Qué vas a importar", scope), destination.node],
    el("div", { class: "file-box" }, fields),
    el("div", { class: "row" }, submit,
      el("span", { class: "muted small" }, "Los originales quedan guardados en privado."))),
  async (data, messages) => {
    const files = data.getAll("files").filter(file => file instanceof File && file.size > 0);
    const urls = String(data.get("urls") ?? "").trim();
    const text = String(data.get("text") ?? "").trim();
    if (!files.length && !urls && !text) throw new Error("Agrega al menos un archivo, un enlace o texto.");
    const urlCount = urls.split(/\r?\n/).map(value => value.trim()).filter(Boolean).length;
    if (files.length + urlCount + Boolean(text) > 1) {
      throw new Error("Para importar una introducción o una lección completa, usa una sola fuente.");
    }
    const payload = new FormData();
    for (const file of files) payload.append("files", file);
    if (urls) payload.set("urls", urls);
    if (text) payload.set("text", text);
    payload.set("kind", "auto");
    const selection = destination.selection();
    const target = {
      year: selection.year, quarterId: selection.quarterId,
      level: scope.value === "introduction" ? "quarter" : "week",
      element: scope.value === "introduction" ? "introduction" : "lesson",
      ...(scope.value === "week" ? { lessonId: selection.lessonId } : {}),
    };
    payload.set("target", JSON.stringify(target));
    if (ctx.capabilities.browser && data.has("index")) payload.set("index", "true");
    const automatic = ["introduction", "week"].includes(scope.value);
    messages.replaceChildren(feedback(automatic
      ? "Analizando. Si se reconoce la estructura, se guardará automáticamente."
      : ctx.capabilities.browser ? "Analizando las fuentes. Un PDF escaneado puede tardar varios minutos…" : "Registrando las fuentes…"));
    const { job } = await ctx.draftRequest("import", { method: "POST", data: payload });
    const outcome = {
      failed: ["No se pudo analizar la fuente.", "error"],
      partial: ["Se analizaron algunas fuentes. Revisa los resultados.", "warn"],
    }[job.status];
    if (outcome) messages.replaceChildren(feedback(...outcome));
    else if (!automatic) messages.replaceChildren(feedback(ctx.capabilities.browser ? "Fuentes analizadas." : "Trabajo registrado en el historial.", "success"));
    await onJob(job, { ...target, importLevel: scope.value }, messages);
  });
  const target = catalogTarget(ctx);
  const guided = bindForm(el("form", { class: "stack-compact" }, target.node,
    button("Consultar los siete días", { type: "submit", appearance: "secondary" })),
  async () => {
    const quarter = ctx.draft.snapshot.quarters[target.quarter.value];
    const lesson = quarter?.lessons?.find(item => item.id === target.lesson.value);
    if (!lesson) throw new Error("Elige una lección para consultar Adventech.");
    const { job } = await ctx.draftRequest("import/adventech", {
      method: "POST", data: { year: quarter.year, quarterNumber: quarter.quarterNumber, lessonNumber: lesson.number,
        target: { ...target.selection(), level: "week" } },
    });
    await onJob(job, { quarterId: quarter.id, lessonId: lesson.id });
  });
  return card("Importar contenido", el("div", { class: "stack" }, form,
    el("details", { class: "disclosure" }, el("summary", {}, "Importar desde Adventech"), guided)));
}

function importDetail(ctx, job) {
  const form = el("form", { class: "stack" });
  const selected = new Map();
  const suggested = [];
  const suggestedCounts = new Map();
  const anyFragments = (job.items ?? []).some(item => item.result?.fragments?.length);
  const run = el("div", { class: "stack" });
  for (const [itemIndex, item] of (job.items ?? []).entries()) {
    const result = item.result;
    const originalHref = "/admin/api/drafts/" + encodeURIComponent(ctx.draft.id)
      + "/import/" + encodeURIComponent(job.id) + "/original/" + itemIndex;
    const fragments = [];
    for (const [fragmentIndex, fragment] of (result?.fragments ?? []).entries()) {
      const part = importFragment(ctx, fragment, itemIndex, fragmentIndex, selected, job.target);
      fragments.push(part.node);
      const hint = fragment.destination;
      if (fragment.suggestedContentType === "quarter-introduction") {
        suggested.push({ choose: part.selectSuggested });
      } else if (hint) {
        const key = [hint.quarterId, hint.lessonId, hint.dayId].join("/");
        suggested.push({ key, choose: part.selectSuggested });
        suggestedCounts.set(key, (suggestedCounts.get(key) ?? 0) + 1);
      } else if (!job.target && fragment.suggestedDayId) suggested.push({ choose: part.selectSuggested });
    }
    run.append(el("details", { class: "disclosure", open: Boolean(fragments.length || item.error) },
      el("summary", {}, item.name || result?.name || "Fuente " + (itemIndex + 1)),
      el("div", { class: "stack-compact" },
        el("div", { class: "row" }, jobStatus(item.status),
          result?.kind ? el("span", { class: "small muted" }, result.kind) : null,
          ctx.capabilities.browser && item.original ? messageButton("Guardar original", async () => {
            const blob = await ctx.draftRequest("import/" + job.id + "/original/" + itemIndex);
            const href = URL.createObjectURL(blob);
            const link = el("a", { href, download: item.name || "original" });
            link.click();
            setTimeout(() => URL.revokeObjectURL(href), 1000);
          }, { appearance: "secondary small" }) : !ctx.capabilities.browser && (result || item.original || item.hasOriginal)
            ? actionLink("Descargar original", originalHref, "small secondary", { download: true }) : null),
        result?.originUrl ? el("p", { class: "muted small wrap" }, result.originUrl) : null,
        result?.warnings?.length ? feedback("Puntos a revisar", "warn", result.warnings) : null,
        item.error ? feedback(typeof item.error === "string" ? item.error : item.error.message || "Error al procesar la fuente.", "error") : null,
        fragments,
        !fragments.length && result && !item.error ? empty("Sin fragmentos. Revisa el archivo original.") : null)));
  }
  const structure = importStructure(ctx, job);
  if (structure) form.append(structure);
  if (busyJobs.has(job.status)) form.append(feedback("El trabajo sigue en curso."));
  if (job.error) form.append(feedback(typeof job.error === "string" ? job.error : job.error.message, "error"));
  form.append(run);
  if (ctx.canEdit && anyFragments) {
    const unique = suggested.filter(item => !item.key || suggestedCounts.get(item.key) === 1);
    form.append(el("div", { class: "row" },
      unique.length ? button("Seleccionar destinos sugeridos", { appearance: "secondary", onClick: () => {
        unique.forEach(item => item.choose());
      } }) : null,
      button("Aplicar selección al borrador", { type: "submit" }),
      el("span", { class: "muted small" }, "Confirma destino, título, fecha y texto de cada fragmento.")));
    bindForm(form, async () => {
      if (!selected.size) throw new Error("Selecciona los fragmentos que deseas aplicar.");
      const assignments = [...selected.values()].map(read => read());
      const targets = new Set(assignments.map(item => item.contentType === "quarter-introduction"
        ? item.quarterId + "/introduction" : [item.quarterId, item.lessonId, item.dayId].join("/")));
      if (targets.size !== assignments.length) throw new Error("Asignaste más de un fragmento al mismo día. Combina el texto o elige otro destino.");
      await ctx.draftRequest("import/" + encodeURIComponent(job.id) + "/apply", {
        method: "POST", data: { version: ctx.draft.version, assignments },
      });
      ctx.selection.jobId = job.id;
      if (assignments.length === 1) {
        const [assignment] = assignments;
        ctx.selection.quarterId = assignment.quarterId;
        if (assignment.lessonId) ctx.selection.lessonId = assignment.lessonId;
        if (assignment.dayId) ctx.selection.dayId = assignment.dayId;
      }
      await ctx.refreshDraft();
      ctx.notify(assignments.length === 1
      ? assignments[0].contentType === "quarter-introduction" ? "Introducción del trimestre guardada." : "Fragmento guardado en la lección."
        : assignments.length + " fragmentos guardados en el borrador.");
    });
  }
  return card("Resultado de la importación", form, { action: jobStatus(job.status) });
}

function importStructure(ctx, job) {
  const target = job.target;
  if (!target) return null;
  const quarter = ctx.draft.snapshot.quarters[target.quarterId];
  const introduction = (job.items ?? []).flatMap(item => item.result?.fragments ?? [])
    .filter(fragment => fragment.suggestedContentType === "quarter-introduction").length;
  const fragments = (job.items ?? []).flatMap(item => item.result?.fragments ?? []);
  if (target.element === "introduction") {
    return card("Elemento detectado", el("div", { class: "structure-summary" }, el("p", {}, introduction
      ? "Introducción del trimestre · lista para revisar y aplicar."
      : "No se reconoció una introducción en el archivo cargado.")));
  }
  if (target.element === "lesson") {
    const lesson = quarter?.lessons?.find(item => item.id === target.lessonId);
    const days = new Set(fragments.flatMap(fragment => fragment.destination?.dayId ? [fragment.destination.dayId] : []));
    const names = lesson?.days.filter(day => days.has(day.id)).map(day => day.dayName ?? day.id) ?? [];
    return card("Lección detectada", el("div", { class: "structure-summary" },
      el("p", {}, (lesson ? "Lección " + lesson.number : "Lección elegida") + " · " + days.size + " de 7 días detectados."),
      names.length ? el("p", { class: "small muted" }, "Se distribuirán internamente: " + names.join(" · ") + ".") : null));
  }
  if (target.level !== "quarter") return null;
  const lessons = new Map();
  for (const item of job.items ?? []) {
    const fragments = item.result?.fragments ?? [];
    const sourceLesson = item.result?.sourceLessonNumber;
    if (sourceLesson && !lessons.has(sourceLesson)) lessons.set(sourceLesson, new Set());
    for (const fragment of fragments) {
      const number = fragment.suggestedLessonNumber ?? sourceLesson;
      if (!number) continue;
      if (!lessons.has(number)) lessons.set(number, new Set());
      if (fragment.suggestedDayId) lessons.get(number).add(fragment.suggestedDayId);
    }
  }
  const rows = [el("p", {}, introduction
    ? "Introducción del trimestre detectada."
    : "No se detectó un archivo de introducción.")];
  for (let number = 1; number <= 13; number++) {
    const days = lessons.get(number)?.size ?? 0;
    rows.push(el("p", { class: "small" }, "Lección " + number + " · " + days + " de 7 días"));
  }
  return card("Estructura detectada", el("div", { class: "structure-summary" }, rows));
}

function importFragment(ctx, fragment, item, index, selected, scope) {
  if (fragment.suggestedContentType === "quarter-introduction") {
    return importQuarterIntroduction(ctx, fragment, item, index, selected, scope);
  }
  const key = item + ":" + index;
  const label = fragment.title || fragment.location || "Fragmento " + (index + 1);
  const proposed = fragment.destination;
  const namedDay = proposed && ctx.draft.snapshot.quarters[proposed.quarterId]?.lessons
    .find(lesson => lesson.id === proposed.lessonId)?.days.find(day => day.id === proposed.dayId)?.dayName;
  const entry = el("details", { class: "disclosure" }, el("summary", {}, label,
    namedDay ? " · " + namedDay : scope ? " · Elegir destino" : ""));
  let details;
  let applyToggle;
  const open = () => {
    if (details) return;
    const sourcePreview = el("div", { class: "preview" }, readingPreview(fragment.text));
    const source = el("div", { class: "stack-compact" },
      el("h3", {}, "Texto extraído"),
      fragment.location ? el("p", { class: "muted small" }, fragment.location) : null,
      sourcePreview, referencesList(fragment.referenceSuggestions),
      fragment.suggestedKeyVerse?.reference
        ? el("p", { class: "muted small" }, "Versículo sugerido · ", fragment.suggestedKeyVerse.reference.display || fragment.suggestedKeyVerse.reference)
        : null,
      fragment.warnings?.length ? feedback("Puntos a confirmar", "warn", fragment.warnings) : null);
    if (!ctx.canEdit) {
      details = source;
      entry.append(details);
      return;
    }
    const target = catalogTarget(ctx, { lessons: true, days: true });
    if (scope) target.reset(fragment.destination ?? scope);
    const assignedAutomatically = ["week", "quarter"].includes(scope?.level) && Boolean(fragment.destination?.dayId);
    const q = ctx.draft.snapshot.quarters[target.quarter.value];
    const suggestedLesson = !scope && q?.lessons?.find(lesson => lesson.number === fragment.suggestedLessonNumber);
    if (suggestedLesson) {
      target.lesson.value = suggestedLesson.id;
      target.updateDays();
    }
    if (!scope && fragment.suggestedDayId && Array.from(target.day.options).some(option => option.value === fragment.suggestedDayId)) {
      target.day.value = fragment.suggestedDayId;
    }
    const existing = el("div", { class: "preview" });
    const title = input("importedTitle", fragment.title || "");
    const lessonTitle = fragment.suggestedLessonTitle
      ? input("importedLessonTitle", fragment.suggestedLessonTitle) : null;
    const date = input("importedDate", scope ? fragment.destination?.date ?? "" : fragment.suggestedDate || "", { type: "date" });
    const text = area("importedText", fragment.text, { rows: "7" });
    const verse = input("importedVerseRef", fragment.suggestedKeyVerse?.reference?.display ?? fragment.suggestedKeyVerse?.reference ?? "");
    const verseText = area("importedVerseText", fragment.suggestedKeyVerse?.text ?? "", { rows: "2" });
    const pick = checkbox("choose", "Aplicar este fragmento", false, { "data-fragment-toggle": key });
    const toggle = pick.querySelector("input");
    applyToggle = toggle;
    function refreshCurrent() {
      const currentQuarter = ctx.draft.snapshot.quarters[target.quarter.value];
      const lesson = currentQuarter?.lessons?.find(item => item.id === target.lesson.value);
      const day = lesson?.days?.find(item => item.id === target.day.value);
      const previous = day?.contentMarkdown || (day?.contentBlocks ?? []).map(block => block.text || "").join("\n\n");
      existing.replaceChildren(el("h4", {}, day?.title || "Sin título"), ...readingPreview(previous));
    }
    for (const control of [target.year, target.quarter, target.lesson, target.day]) control.addEventListener("change", refreshCurrent);
    refreshCurrent();
    toggle.addEventListener("change", () => {
      if (toggle.checked) {
        selected.set(key, () => ({
          item, fragment: index, quarterId: target.quarter.value, lessonId: target.lesson.value, dayId: target.day.value,
          title: title.value.trim() || undefined, date: date.value || undefined, contentMarkdown: text.value,
          lessonTitle: lessonTitle?.value.trim() || undefined,
          keyVerseReference: verse.value.trim() || undefined, keyVerseText: verseText.value.trim() || undefined,
        }));
      } else selected.delete(key);
    });
    const destinationInfo = fragment.destination && namedDay
      ? el("p", { class: "muted small" }, "Se guardará automáticamente en Lección " + (suggestedLesson?.number ?? fragment.suggestedLessonNumber ?? "") + " · " + namedDay + ".")
      : null;
    if (assignedAutomatically) target.node.hidden = true;
    details = el("div", { class: "stack" }, pick, target.node, destinationInfo,
      el("div", { class: "editor-grid" }, source,
        el("div", { class: "stack-compact" }, el("h3", {}, "Lectura actual del destino"), existing)),
      el("div", { class: "form-grid" }, lessonTitle ? field("Título de la lección", lessonTitle) : null,
        field("Título del día", title), field("Fecha", date),
        field("Texto que se guardará", text, { wide: true })),
      el("details", { class: "disclosure" }, el("summary", {}, "Versículo clave"),
        el("div", { class: "form-grid" }, field("Referencia", verse), field("Texto", verseText))));
    entry.append(details);
  };
  entry.addEventListener("toggle", () => { if (entry.open) open(); });
  return { node: entry, selectSuggested() {
    open();
    if (!applyToggle) return;
    applyToggle.checked = true;
    applyToggle.dispatchEvent(new Event("change"));
  } };
}

function importQuarterIntroduction(ctx, fragment, item, index, selected, scope) {
  const key = item + ":" + index;
  const entry = el("details", { class: "disclosure" }, el("summary", {}, "Introducción del trimestre"));
  let details;
  let applyToggle;
  const open = () => {
    if (details) return;
    const source = el("div", { class: "stack-compact" },
      el("h3", {}, "Texto extraído"),
      fragment.location ? el("p", { class: "muted small" }, fragment.location) : null,
      el("div", { class: "preview" }, readingPreview(fragment.text)), referencesList(fragment.referenceSuggestions),
      fragment.warnings?.length ? feedback("Puntos a confirmar", "warn", fragment.warnings) : null);
    if (!ctx.canEdit) {
      details = source;
      entry.append(details);
      return;
    }
    const target = catalogTarget(ctx, { lessons: false });
    if (scope) target.reset(scope);
    const quarter = () => ctx.draft.snapshot.quarters[target.quarter.value];
    const subtitle = input("importedTitle", fragment.title || "");
    const text = area("importedText", fragment.text, { rows: "12" });
    const existing = el("div", { class: "preview" });
    const updatePreview = () => {
      const current = quarter();
      existing.replaceChildren(...readingPreview(current?.description ?? ""));
    };
    target.quarter.addEventListener("change", updatePreview);
    updatePreview();
    const pick = checkbox("choose", "Aplicar a la introducción del trimestre", false, { "data-fragment-toggle": key });
    const toggle = pick.querySelector("input");
    applyToggle = toggle;
    toggle.addEventListener("change", () => {
      if (toggle.checked) {
        selected.set(key, () => ({ contentType: "quarter-introduction", item, fragment: index,
          quarterId: target.quarter.value, title: subtitle.value.trim() || undefined, contentMarkdown: text.value }));
      } else selected.delete(key);
    });
    details = el("div", { class: "stack" }, pick, target.node,
      el("div", { class: "editor-grid" }, source,
        el("div", { class: "stack-compact" }, el("h3", {}, "Introducción actual"), existing)),
      el("div", { class: "form-grid" },
        field("Subtítulo propuesto", subtitle), field("Texto que se guardará", text, { wide: true })));
    entry.append(details);
  };
  entry.addEventListener("toggle", () => { if (entry.open) open(); });
  return { node: entry, selectSuggested() {
    open();
    if (!applyToggle) return;
    applyToggle.checked = true;
    applyToggle.dispatchEvent(new Event("change"));
  } };
}

function workflowAction(ctx, action, label, help, tone = "secondary") {
  const form = bindForm(el("form", { class: "stack-compact" },
    field("Comentario", area("comment", "", { rows: "2", maxlength: 1000 }), { help }),
    button(label, { type: "submit", appearance: tone })),
  data => ctx.lifecycle(action, { comment: String(data.get("comment") ?? "").trim() }));
  return form;
}

function releaseInfo(ctx) {
  const inner = el("div", { class: "stack-compact", "aria-live": "polite" });
  let timer;
  function show(release) {
    inner.replaceChildren();
    if (!release) {
      inner.append(empty("Todavía no se ha preparado una vista previa para esta revisión."));
      return;
    }
    inner.append(status(release.status));
    if (release.error) inner.append(feedback(typeof release.error === "string" ? release.error : release.error.message, "error"));
    if (release.changes?.length) {
      inner.append(el("details", { class: "disclosure" }, el("summary", {}, "Archivos con cambios"),
        el("ul", {}, release.changes.map(change => el("li", { class: "wrap" }, typeof change === "string" ? change : change.path)))));
    }
    const preview = samePath(release.previewUrl);
    const download = samePath(release.downloadUrl);
    if (preview || download) inner.append(el("div", { class: "row" },
      preview ? actionLink("Abrir vista previa", preview, "secondary", { target: "_blank", rel: "noopener" }) : null,
      download ? actionLink("Descargar paquete aprobado", download, "", { download: true }) : null));
    if (busyJobs.has(release.status)) timer = setTimeout(poll, 4000);
  }
  async function poll() {
    if (!inner.isConnected) return;
    try {
      const fresh = await ctx.refreshDraft(false);
      if (!inner.isConnected) return;
      const release = fresh.release ?? fresh.draft?.release;
      if (release && !busyJobs.has(release.status)) ctx.render();
      else show(release);
    } catch (error) {
      if (inner.isConnected) setFeedback(inner, error);
    }
  }
  show(ctx.release);
  return card("Vista previa local", [inner, ctx.capabilities.prepare && !busyJobs.has(ctx.release?.status)
    ? el("div", { class: "form-actions" },
      messageButton(ctx.release?.status === "failed" ? "Reintentar preparación" : "Preparar vista previa",
        async () => {
          clearTimeout(timer);
          await ctx.lifecycle("prepare");
        }, { appearance: "secondary", lead: "eye" }))
    : null], { caption: "Se construye con el lector público y el contenido de este borrador." });
}

const actionText = {
  create: "Borrador creado", created: "Borrador creado", change: "Contenido guardado", updated: "Contenido guardado",
  submit: "Enviado a revisión", submitted: "Enviado a revisión", approve: "Aprobado", approved: "Aprobado",
  reopen: "Devuelto a edición", reopened: "Devuelto a edición", prepare: "Preparación solicitada", prepared: "Vista previa preparada",
  restore: "Restaurado a un nuevo borrador", "import.apply": "Importación aplicada",
  "draft.created": "Borrador creado", "draft.editing": "Devuelto a edición", "draft.submitted": "Enviado a revisión",
  "draft.approved": "Versión aprobada", "draft.restored": "Borrador recuperado", "release.queued": "Preparación solicitada",
  "release.ready": "Vista previa preparada", "release.failed": "Preparación fallida", "release.downloaded": "Paquete descargado",
  "year.create": "Año creado", "quarter.create": "Trimestre creado", "quarter.update": "Trimestre actualizado",
  "quarter.status": "Estado del trimestre actualizado", "lesson.update": "Ficha de lección guardada",
  "day.update": "Lectura guardada", "import.applied": "Importación aplicada", "resource.upsert": "Recurso guardado",
  "resource.remove": "Recurso retirado", "reading.upsert": "Lectura extra guardada", "site.update": "Apariencia o navegación guardada",
};

export function publicationView(ctx) {
  if (ctx.capabilities.browser) return browserPublication(ctx);
  const current = ctx.draft;
  const ownDraft = (current.ownerId ?? current.owner?.id ?? current.owner) === ctx.user.id
    || (current.owner?.username ?? current.owner) === ctx.user.username;
  const issues = ctx.issues ?? [];
  const conditions = issues.length
    ? feedback("Completa estos puntos antes de enviar a revisión.", "warn", issues.slice(0, 12))
    : feedback("Validación del catálogo completa.", "success");
  const actions = [];
  if (ctx.canEdit && issues.length === 0) {
    actions.push(workflowAction(ctx, "submit", "Enviar a revisión", "Añade un contexto breve para quien revisa.", ""));
  }
  if (current.status === "submitted" && ctx.capabilities.review && !ownDraft && ctx.release?.status === "ready") {
    actions.push(workflowAction(ctx, "approve", "Aprobar versión", "Confirma que revisaste la vista previa.", ""));
  }
  if (current.status === "submitted" && ctx.capabilities.review && !ownDraft && ctx.release?.status !== "ready") {
    actions.push(feedback("Prepara la vista previa de esta revisión para poder aprobar."));
  }
  if (current.status === "submitted" && ctx.capabilities.review && ownDraft) {
    actions.push(feedback("Otra persona con permiso de revisión puede aprobar este borrador."));
  }
  if (current.status !== "editing" && (ctx.capabilities.review || (ctx.capabilities.edit && ownDraft && current.status === "submitted"))) {
    actions.push(workflowAction(ctx, "reopen", "Volver a edición", "Al reabrir, se deberá revisar la versión siguiente."));
  }
  const release = releaseInfo(ctx);
  const timeline = ctx.history.length
    ? el("ul", { class: "list history" }, ctx.history.map(item =>
      el("li", { class: "item-text" }, el("strong", {}, actionText[item.action] ?? item.action),
        el("span", { class: "muted small" }, item.actor?.username ?? item.actor ?? "Sistema", " · ", formattedDate(item.createdAt)),
        item.comment ? el("p", {}, item.comment) : null)))
    : empty("Sin eventos para este borrador.");
  const restore = ctx.capabilities.manage && current.status === "approved"
    ? bindForm(el("form", { class: "stack-compact" },
      field("Nombre del borrador", input("title", ("Restauración · " + current.title).slice(0, 100), { required: true, maxlength: 100 })),
      button("Crear copia de esta versión", { appearance: "secondary", type: "submit" })),
    async data => {
      const result = await ctx.draftRequest("restore", { method: "POST", data: { title: data.get("title") } });
      await ctx.openDraft(result.draft.id);
    }) : null;
  const body = el("div", { class: "stack" },
    el("div", { class: "grid-2" },
      card("Estado de revisión", el("div", { class: "stack" }, conditions, actions),
        { caption: "Revisión " + current.version, action: status(current.status) }),
      release),
    card("Historial", timeline),
    restore ? card("Recuperar versión", restore, { caption: "La copia inicia un borrador separado." }) : null);
  return ctx.page("Revisión y publicación", current.title, body);
}

const releaseStartTimes = new Map();

function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(total / 60);
  const secs = String(total % 60).padStart(2, "0");
  return mins + ":" + secs;
}

function releaseProgress(release, local) {
  const states = ["submitting", "validating", "deploying", "published"];
  const steps = local
    ? [["submitting", "Preparando"], ["validating", "Validando copia"], ["deploying", "Actualizando"], ["published", "Publicado"]]
    : [["submitting", "GitHub · Envío"], ["validating", "GitHub · Validación"], ["deploying", "Vercel · Despliegue"], ["published", "Publicado"]];
  const messages = {
    submitting: "Enviando las piezas seleccionadas a GitHub…",
    validating: local ? "Construyendo y comprobando la copia local…" : "GitHub Actions está validando y construyendo el sitio…",
    deploying: "Validación lista. Esperando el despliegue en Vercel…",
    published: "Las piezas seleccionadas ya están publicadas en línea.",
    failed: "La actualización se detuvo. Tus cambios siguen guardados en tu borrador.",
  };
  const currentIndex = states.indexOf(release.state);
  const pending = ["submitting", "validating", "deploying"].includes(release.state);
  const failed = release.state === "failed";
  const done = release.state === "published";
  const key = release.branch || release.commit || release.id || "current";
  if (!releaseStartTimes.has(key)) {
    const parsed = release.startedAt ? Date.parse(release.startedAt) : NaN;
    releaseStartTimes.set(key, Number.isFinite(parsed) ? parsed : Date.now());
  }
  const started = releaseStartTimes.get(key);
  const elapsed = pending ? el("span", { class: "release-elapsed", "aria-live": "off" }, formatElapsed(Date.now() - started)) : null;
  if (elapsed) {
    const tick = setInterval(() => {
      if (!elapsed.isConnected) return clearInterval(tick);
      elapsed.textContent = formatElapsed(Date.now() - started);
    }, 1000);
  }
  const head = el("div", { class: "release-status-row" + (done ? " is-done" : failed ? " is-failed" : " is-active"), role: "status", "aria-live": "polite" },
    el("div", { class: "release-status-main" },
      pending ? el("span", { class: "spinner", "aria-hidden": "true" })
        : done ? icon("checkCircle", 18) : icon("arrow", 18),
      el("span", { class: "release-status-text" }, messages[release.state] ?? "Estado actualizado.")),
    elapsed);

  const bar = el("div", { class: "release-bar", "data-stage": release.state, "aria-hidden": "true" },
    el("span", { class: "release-bar-fill" + (pending ? " is-moving" : "") }));

  const list = el("ol", { class: "release-steps", "aria-label": "Avance de publicación" }, steps.map(([, label], index) => {
    let stage = "upcoming";
    if (done || (currentIndex >= 0 && index < currentIndex)) stage = "done";
    else if (currentIndex === index) stage = "active";
    else if (failed && index === 1) stage = "failed";
    const marker = stage === "active"
      ? el("span", { class: "spinner spinner-sm", "aria-hidden": "true" })
      : stage === "done"
        ? icon("checkCircle", 16)
        : el("span", { class: "release-step-num", "aria-hidden": "true" }, String(index + 1));
    return el("li", { class: "release-step is-" + stage },
      el("span", { class: "release-step-icon" }, marker),
      el("span", { class: "release-step-label" }, label));
  }));

  return el("div", { class: "release-progress" }, head, bar, list);
}

function browserPublication(ctx) {
  const release = ctx.release;
  const local = ctx.capabilities.sandbox;
  const testSite = local || ctx.capabilities.staging;
  const pending = ["submitting", "validating", "deploying"].includes(release?.state);
  const releaseUrl = release?.pages?.[0] ?? "/";
  const pieces = ctx.pieces;
  const choices = new Map();
  const review = el("ul", { class: "publication-pieces" });
  const action = messageButton(testSite ? "Publicar selección en pruebas" : "Publicar", async () => {
    const ids = [...choices].filter(([, control]) => control.checked && !control.disabled).map(([id]) => id);
    if (testSite && !ids.length) return;
    const selection = pieces.filter(piece => ids.includes(piece.id));
    const activation = ids.includes("vigencia");
    const widgets = [...new Set(selection.flatMap(piece => piece.dependentWidgets ?? []))];
    const summary = selection.map(piece => piece.label).join(" · ") +
      (widgets.length && !ids.includes("site") ? ". Se añadirán sus widgets: " + widgets.join(", ") : "");
    if (testSite && !await confirmDialog("Publicar selección en pruebas",
      activation ? summary + ". Esta selección incluye el cambio de vigencia." : summary + ".", "Publicar")) return;
    await ctx.publish(ids);
  }, { appearance: "", "data-cms-publish": "", disabled: pending || testSite, lead: "import" });
  const updateChoices = () => {
    for (const piece of pieces.filter(item => item.parent)) {
      const child = choices.get(piece.id);
      child.disabled = choices.get(piece.parent)?.checked === true;
      if (child.disabled) child.checked = false;
    }
    const count = [...choices.values()].filter(control => control.checked).length;
    action.disabled = pending || !count;
  };
  const group = id => pieces.filter(piece => piece.parent === id);
  for (const piece of pieces.filter(item => !item.parent)) {
    const makeChoice = item => {
      const node = checkbox("piece", item.label, false, { value: item.id });
      const input = node.querySelector("input");
      choices.set(item.id, input);
      input.addEventListener("change", updateChoices);
      return node;
    };
    const days = group(piece.id);
    review.append(el("li", { class: "publication-piece" },
      piece.quarterTitle ? el("small", { class: "muted" }, piece.quarterTitle) : null,
      makeChoice(piece),
      piece.dependentWidgets?.length ? el("small", { class: "muted" }, "Incluye los widgets " + piece.dependentWidgets.join(", ")) : null,
      days.length ? el("details", {}, el("summary", {}, "Elegir días por separado"), days.map(makeChoice)) : null));
  }
  const body = el("div", { class: "stack" },
    release ? card("Última actualización", el("div", { class: "stack" },
      releaseProgress(release, local),
      release.error ? feedback(release.error, "warn", release.details) : null,
      release.state === "published" ? actionLink("Abrir lo publicado", releaseUrl, "secondary", { target: "_blank", rel: "noopener", trail: "external" }) : null,
      release.state === "failed" && release.log ? actionLink("Ver detalle de GitHub", release.log, "secondary", { target: "_blank", rel: "noopener noreferrer", trail: "external" }) : null)) : null,
    card("Piezas pendientes", el("div", { class: "stack" },
      testSite ? pieces.length
        ? el("p", {}, "Marca las piezas que ya revisaste. Las demás quedan en tu borrador.")
        : empty("Cuando guardes una edición, aparecerá aquí para que la puedas publicar.") : null,
      testSite && pieces.length ? review : null,
      !ctx.connected
        ? el("div", { class: "row" }, el("p", { class: "muted" }, "Para publicar, conecta GitHub desde Ajustes técnicos."),
          actionLink("Ir a Ajustes técnicos", "#ajustes"))
        : ctx.canEdit && (!testSite || pieces.length) ? action : null)),
    publicationHistory(ctx));
  return ctx.page("Publicaciones", "", body);
}

export function settingsView(ctx) {
  const pending = ["submitting", "validating", "deploying"].includes(ctx.release?.state);
  const settings = ctx.connection ?? {};
  const routes = [["Inicio", "/"], ["Biblioteca", "/recursos/"], ["Trimestres", "/trimestres/"], ["Creencias", "/creencias/"]];
  const routesCard = card("Rutas públicas", el("ul", { class: "list" }, routes.map(([label, href]) =>
    el("li", {}, actionLink(label, href, "quiet", { target: "_blank", rel: "noopener noreferrer" })))));
  if (ctx.capabilities.sandbox) {
    return ctx.page("Ajustes técnicos", "", el("div", { class: "stack" },
      card("Copia local", el("p", {}, "Los envíos de prueba de este panel se aplican en este equipo.")), routesCard));
  }
  const connection = bindForm(el("form", { class: "stack-compact", autocomplete: "off", "data-skip-dirty": "" },
    field("Acceso de GitHub", input("token", "", { type: "password", required: true, autocomplete: "off", spellcheck: "false" }),
      { help: "Usa un acceso específico para el repositorio arriba, con permiso de lectura y escritura de contenido." }),
    el("div", { class: "row" }, button(ctx.connected ? "Verificar y reemplazar acceso" : "Conectar GitHub", { type: "submit", disabled: pending }),
      actionLink("Crear acceso en GitHub", "https://github.com/settings/personal-access-tokens/new", "secondary", { target: "_blank", rel: "noopener noreferrer" }))),
  async data => {
    await ctx.request("publication/connect", { method: "POST", data: { token: data.get("token") } });
    await ctx.refresh();
    ctx.notify("Se comprobó el permiso de escritura en GitHub.");
  });
  const disconnect = ctx.connected ? messageButton("Quitar acceso de este navegador", async () => {
    await ctx.request("publication/disconnect", { method: "POST", data: {} });
    await ctx.refresh();
    ctx.notify("Acceso quitado de este navegador. Tu borrador sigue disponible.");
  }, { disabled: pending }) : null;
  return ctx.page("Ajustes técnicos", "", el("div", { class: "stack" },
    card("Destino de publicación", el("dl", { class: "settings-list" },
      el("dt", {}, "Repositorio"), el("dd", {}, settings.repository ?? "jsilvacode/escsab-temporal"),
      el("dt", {}, "Rama"), el("dd", {}, settings.branch ?? "main"),
      el("dt", {}, "Dirección de pruebas"), el("dd", {}, location.origin),
      el("dt", {}, "Versión de este sitio"), el("dd", {}, ctx.commit?.slice(0, 12) || "Pendiente de confirmar"))),
    card("Conexión a GitHub", el("div", { class: "stack" },
      el("p", {}, settings.verifiedAt ? "Escritura comprobada · " + formattedDate(settings.verifiedAt)
        : ctx.connected ? "Acceso guardado. Puedes comprobar un nuevo acceso desde aquí." : "Sin conectar"),
      connection, disconnect)), routesCard));
}

function publicationHistory(ctx) {
  const rows = ctx.revisions.map(item => [item.label, formattedDate(item.at),
    item.canUndo && ctx.canEdit && ctx.connected ? messageButton("Revertir actualización", async () => {
      if (!await confirmDialog("Revertir actualización", "Se aplicará una nueva versión con los cambios de esta actualización revertidos.", "Revertir")) return;
      await ctx.lifecycle("undo", { id: item.id });
    }, { appearance: "small secondary" }) : "—",
  ]);
  return card("Historial de publicaciones", rows.length ? table(["Actualización", "Fecha", "Acción"], rows, { label: "Historial de publicaciones" })
    : empty("Las publicaciones aparecerán aquí."));
}

const intervals = [[60, "Cada hora"], [1440, "Diaria"], [10080, "Semanal"], [43200, "Cada 30 días"]];
const roles = [["admin", "Administrador"], ["editor", "Editor"], ["reviewer", "Revisor"], ["viewer", "Consulta"]];
const owns = (ctx, draft) => ctx.capabilities.manage || draft?.ownerId === ctx.user.id;
const editableDestinations = ctx => ctx.drafts.filter(draft => draft.status === "editing" && owns(ctx, draft));

function sourceConfiguration(ctx, source, onSave, onCancel) {
  const feeds = source ?? {};
  const purpose = select("purpose", [
    ["lesson", "Extraer lecciones"],
    ["resource", "Verificar un recurso"],
    ["quarter-resources", "Consultar audio y PPT del trimestre"],
    ["resource-index", "Buscar audios o PPT desde un índice"],
  ], feeds.purpose ?? "lesson");
  const kind = select("kind", [["auto", "Detectar formato"], ["pdf", "PDF"], ["html", "HTML"], ["markdown", "Markdown"]],
    feeds.kind || "auto");
  const url = input("url", feeds.url, { placeholder: "https://fuente.cl/material" });
  const urlField = field("URL", url, { wide: true });
  const kindField = field("Formato", kind);
  const editable = editableDestinations(ctx);
  const choices = editable.filter(draft => draft.id !== feeds.draftId).map(item => [item.id, item.title]);
  if (feeds.draftId) choices.unshift([feeds.draftId, ctx.drafts.find(draft => draft.id === feeds.draftId)?.title ?? "Borrador de origen"]);
  const preferred = feeds.draftId ?? (ctx.canEdit ? ctx.draft?.id : editable[0]?.id) ?? "";
  const draftChoice = select("draftId", [["", "Elige un borrador"], ...choices], preferred, { required: true });
  const resourceSettings = el("div", { class: "stack-compact wide" });
  const q = select("quarterId", [], "");
  const lesson = select("lessonNumber", [], "");
  const day = select("dayId", [], "");
  const title = input("resourceTitle", feeds.resource?.title, { maxlength: 180 });
  const credit = input("credit", feeds.resource?.credit, { maxlength: 180 });
  const type = select("type", [["audio", "Audio diario"], ["ppt", "Presentación semanal"]], feeds.resource?.type ?? "audio");
  let catalog = draftChoice.value === ctx.draft?.id ? ctx.draft.snapshot.quarters : {};
  let query = 0;
  const lessonField = field("Lección", lesson);
  const dayField = field("Día", day);
  const typeField = field("Tipo de material", type);
  const titleField = field("Título del material", title);
  const creditField = field("Crédito", credit);
  const updateDays = () => {
    const selected = catalog[q.value]?.lessons?.find(item => String(item.number) === lesson.value);
    day.replaceChildren(...(selected?.days ?? []).map(item => el("option", { value: item.id }, item.dayName)));
    if (feeds.resource?.dayId && Array.from(day.options).some(item => item.value === feeds.resource.dayId)) day.value = feeds.resource.dayId;
  };
  const updateLessons = () => {
    lesson.replaceChildren(...(catalog[q.value]?.lessons ?? []).map(item => el("option", { value: item.number }, lessonLabel(item))));
    if (feeds.resource?.lessonNumber && Array.from(lesson.options).some(item => Number(item.value) === feeds.resource.lessonNumber)) {
      lesson.value = String(feeds.resource.lessonNumber);
    }
    updateDays();
  };
  const updateQuarter = () => {
    const choices = Object.values(catalog).sort((a, b) => b.year - a.year || b.quarterNumber - a.quarterNumber);
    q.replaceChildren(...choices.map(item => el("option", { value: item.id }, quarterLabel(item))));
    if (catalog[feeds.resource?.quarterId]) q.value = feeds.resource.quarterId;
    updateLessons();
  };
  const updateDraft = async () => {
    const sequence = ++query;
    if (!draftChoice.value) {
      catalog = {};
      updateQuarter();
      return;
    }
    if (draftChoice.value === ctx.draft?.id) {
      catalog = ctx.draft.snapshot.quarters;
      updateQuarter();
      return;
    }
    try {
      const result = await ctx.request("drafts/" + encodeURIComponent(draftChoice.value));
      if (sequence !== query) return;
      catalog = result.draft.snapshot.quarters;
      updateQuarter();
    } catch (error) {
      if (sequence !== query) return;
      catalog = {};
      updateQuarter();
      ctx.notify(error.message, "error");
    }
  };
  const updatePurpose = () => {
    const withResource = purpose.value !== "lesson";
    const single = purpose.value === "resource";
    urlField.hidden = purpose.value === "quarter-resources";
    url.required = !urlField.hidden;
    kindField.hidden = withResource;
    resourceSettings.hidden = !withResource;
    q.required = withResource;
    typeField.hidden = !single && purpose.value !== "resource-index";
    for (const field of [lessonField, dayField, titleField, creditField]) field.hidden = !single;
    dayField.hidden = !single || type.value !== "audio";
    lesson.required = single;
    day.required = single && type.value === "audio";
    title.required = single;
  };
  resourceSettings.append(el("div", { class: "form-grid" },
    field("Trimestre de destino", q), typeField, lessonField, dayField, titleField, creditField));
  q.addEventListener("change", updateLessons);
  lesson.addEventListener("change", updateDays);
  type.addEventListener("change", updatePurpose);
  purpose.addEventListener("change", updatePurpose);
  draftChoice.addEventListener("change", updateDraft);
  updateQuarter();
  updatePurpose();
  if (draftChoice.value && draftChoice.value !== ctx.draft?.id) void updateDraft();

  const frequency = Number(feeds.intervalMinutes) || 10080;
  const frequencyOptions = intervals.some(([value]) => value === frequency)
    ? intervals : [...intervals, [frequency, "Cada " + frequency + " minutos"]];
  const form = bindForm(el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Nombre", input("name", feeds.name, { maxlength: 120, required: true })),
    field("Tarea", purpose, { help: "Los audios y PPT identificados con certeza pasan al borrador para su revisión conjunta." }),
      urlField, kindField, field("Borrador de destino", draftChoice),
      field("Frecuencia", select("intervalMinutes", frequencyOptions, frequency)), resourceSettings),
    checkbox("enabled", "Ejecutar en el horario configurado", feeds.enabled ?? true),
    el("div", { class: "row" },
      button(source ? "Guardar cambios" : "Agregar fuente", { type: "submit" }),
      source ? button("Cancelar", { appearance: "quiet", onClick: onCancel }) : null)),
  async data => {
    const resource = data.get("purpose") === "lesson" ? undefined : { quarterId: q.value };
    if (data.get("purpose") === "resource-index") resource.type = type.value;
    if (data.get("purpose") === "resource") {
      Object.assign(resource, {
        title: title.value, credit: credit.value, type: type.value, lessonNumber: Number(lesson.value),
        role: type.value === "audio" ? "daily-audio" : "weekly-presentation",
        dayId: type.value === "audio" ? day.value : undefined,
      });
    }
    await ctx.request(source ? "sources/" + encodeURIComponent(source.id) : "sources", {
      method: source ? "PATCH" : "POST", data: {
        name: data.get("name"), kind: data.get("purpose") === "lesson" ? kind.value : "auto",
        url: urlField.hidden ? undefined : url.value.trim(), draftId: draftChoice.value,
        purpose: purpose.value, resource, intervalMinutes: Number(data.get("intervalMinutes")), enabled: data.has("enabled"),
      },
    });
    await onSave();
  });
  return form;
}

export function sourcesView(ctx) {
  if (ctx.capabilities.browser) return browserSources(ctx);
  const list = el("div", { class: "stack", "aria-live": "polite" }, el("p", { class: "muted" }, "Cargando fuentes…"));
  const supported = el("div", { class: "stack-compact" });
  const edit = el("div", { class: "stack" });
  let selected = null;
  let releaseTimer;
  const canEditSource = ctx.capabilities.edit || ctx.capabilities.manage;
  function showEdit() {
    edit.replaceChildren(canEditSource && (editableDestinations(ctx).length || selected?.draftId)
      ? card(selected ? "Editar fuente" : "Nueva fuente", sourceConfiguration(ctx, selected, async () => {
        selected = null;
        showEdit();
        await load();
      }, () => { selected = null; showEdit(); }))
      : empty("Selecciona o crea un borrador en edición para configurar una fuente."));
  }
  async function load() {
    clearTimeout(releaseTimer);
    try {
      const { sources = [], allowedHosts = [] } = await ctx.request("sources");
      if (!list.isConnected) return;
      const rows = sources.map(source => {
        const mayManage = canEditSource && owns(ctx, ctx.drafts.find(draft => draft.id === source.draftId));
        return [
        el("div", { class: "item-text" }, el("strong", {}, source.name),
          source.url ? el("span", { class: "muted small wrap" }, source.url) : null),
        el("div", { class: "item-text" }, el("span", {}, source.enabled ? "Programada" : "Pausada"),
          source.enabled && source.nextRunAt ? el("span", { class: "small muted" }, formattedDate(source.nextRunAt)) : null),
        jobStatus(source.state ?? source.lastStatus ?? source.status ?? "pending"),
        formattedDate(source.lastRunAt ?? source.lastRun ?? source.lastCheckedAt),
        el("div", { class: "row" },
          mayManage ? button("Editar", { appearance: "secondary small", onClick: () => {
            selected = source;
            showEdit();
            edit.scrollIntoView({ block: "start" });
          } }) : null,
          mayManage ? messageButton("Ejecutar ahora", async () => {
            await ctx.request("sources/" + encodeURIComponent(source.id) + "/run", { method: "POST", data: {} });
            await load();
            if (list.isConnected) ctx.notify("Ejecución solicitada.");
          }, { appearance: "secondary small" }) : null),
        ];
      });
      list.replaceChildren(rows.length ? table(["Fuente", "Horario", "Resultado", "Última revisión", ""], rows,
        { label: "Fuentes programadas" }) : empty("Aún no hay fuentes programadas."));
      if (sources.some(source => busyJobs.has(source.state ?? source.lastStatus ?? source.status))) {
        releaseTimer = setTimeout(() => { if (list.isConnected) void load(); }, 4000);
      }
      supported.replaceChildren(allowedHosts.length
        ? el("ul", { class: "list" }, allowedHosts.map(host => el("li", {}, typeof host === "string" ? host : host.host)))
        : empty("Aún no hay dominios habilitados."));
      if (ctx.capabilities.manage) {
        supported.append(bindForm(el("form", { class: "stack-compact" },
          field("Dominio exacto", input("host", "", { required: true, placeholder: "recursos.ejemplo.cl" })),
          button("Habilitar dominio", { appearance: "secondary", type: "submit" })),
        async data => {
          await ctx.request("hosts", { method: "POST", data: { host: data.get("host") } });
          await load();
        }));
      }
    } catch (error) {
      if (list.isConnected) setFeedback(list, error);
    }
  }
  showEdit();
  queueMicrotask(load);
  return ctx.page("Fuentes y horarios", "Configura revisiones periódicas, incluidos el audio y el PPT semanal.", el("div", { class: "stack" },
    card("Fuentes programadas", list, { action: messageButton("Actualizar", load, { appearance: "secondary small" }) }),
    el("div", { class: "grid-2" }, edit, card("Dominios permitidos", supported))));
}

const sourceSections = [
  ["lesson", "Lecciones"], ["reading", "Lecturas complementarias"], ["ppt", "PPT semanal"],
  ["audio", "Audio diario"], ["extra", "Lecturas de Reavivados"], ["other", "Otros recursos"],
];

function browserSources(ctx) {
  const target = catalogTarget(ctx, { lessons: true, days: true });
  const quarter = ctx.draft.snapshot.quarters[target.quarter.value];
  const lesson = quarter?.lessons.find(item => item.id === target.lesson.value);
  const day = lesson?.days.find(item => item.id === target.day.value);
  const type = ctx.selection.sourceType ?? "lesson";
  watchCatalog(ctx, target, () => ({ sourceReadingId: undefined, readingDate: undefined, reviewSourceId: undefined, proposedReading: undefined }));
  const switchSource = async (key, focusSelector) => {
    if (key === type) return;
    if (document.querySelector("form[data-cms-dirty='true']") &&
      !await confirmDialog("Cambiar tipo de fuente", "Hay datos sin guardar en el formulario abierto.", "Continuar")) return;
    Object.assign(ctx.selection, target.selection(), { sourceType: key, sourceReadingId: undefined, readingDate: undefined, reviewSourceId: undefined, proposedReading: undefined });
    ctx.render();
    document.querySelector(focusSelector)?.focus();
  };
  const tabs = el("nav", { class: "row source-tabs", "aria-label": "Tipos de fuente" }, sourceSections.map(([key, label]) =>
    button(label, { appearance: key === type ? "small" : "small secondary", "aria-pressed": String(key === type),
      onClick: () => switchSource(key, '.source-tabs [aria-pressed="true"]'),
    })));
  const picker = select("sourceTypePicker", sourceSections, type, { "aria-label": "Tipo de fuente" });
  picker.addEventListener("change", async () => {
    const chosen = picker.value;
    picker.value = type;
    await switchSource(chosen, ".source-tabs-select select");
  });
  const switcher = el("div", { class: "source-tabs-wrap" }, tabs,
    el("div", { class: "source-tabs-select" }, field("Tipo de fuente", picker)));
  let content = empty("Selecciona un trimestre o crea uno desde Años y trimestres.");
  if (quarter && lesson && day) {
    if (type === "lesson" || type === "reading") {
      const review = reviewSourcesPanel(ctx, quarter, type, candidate =>
        useSourceCandidate(ctx, quarter, target, type, candidate));
      content = [review, type === "lesson" ? lessonSource(ctx, quarter, lesson, day) : supplementalSources(ctx, quarter, lesson)];
    }
    else if (type === "audio" || type === "ppt") content = mediaSources(ctx, target, quarter, lesson, day, type);
    else if (type === "extra") content = readings(ctx, quarter, day.date);
    else content = card("Biblioteca y adjuntos", actionLink("Gestionar recursos", "#recursos"));
  }
  return ctx.page("Fuentes", "", el("div", { class: "stack" }, card("Elegir destino", target.node), switcher, content));
}

function chooseAttachmentTarget(ctx, quarter, target, url) {
  const initial = target.selection();
  const kind = select("kind", [["intro", "Introducción"], ["week", "Lección completa"], ["day", "Un día"]], "week");
  const lesson = select("lesson", quarter.lessons.map(item => [item.id, lessonLabel(item)]), initial.lessonId);
  const day = select("day", [], "");
  const lessonField = field("Lección", lesson);
  const dayField = field("Día", day);
  const sync = () => {
    const current = quarter.lessons.find(item => item.id === lesson.value);
    const preferred = day.value || initial.dayId;
    day.replaceChildren(...current.days.map(item => el("option", { value: item.id }, item.dayName)));
    if (current.days.some(item => item.id === preferred)) day.value = preferred;
    lessonField.hidden = kind.value === "intro";
    dayField.hidden = kind.value !== "day";
  };
  for (const control of [kind, lesson]) control.addEventListener("change", sync);
  sync();
  const dialog = el("dialog", { "aria-labelledby": "document-destination-title" },
    el("header", { class: "dialog-head" }, el("h2", { id: "document-destination-title" }, "Elegir dónde incorporar el documento")),
    el("div", { class: "dialog-inner stack" }, field("Ficha", kind), lessonField, dayField, el("div", { class: "row row-end" },
      button("Cancelar", { appearance: "secondary", onClick: () => dialog.close() }),
      button("Continuar", { onClick: () => {
        const found = kind.value === "intro" ? undefined : quarter.lessons.find(item => item.id === lesson.value);
        const selectedDay = kind.value === "day" ? found?.days.find(item => item.id === day.value) : undefined;
        dialog.close();
        void openContextImport(ctx, quarter, found, { originUrl: url, day: selectedDay, fromSources: true });
      } }))));
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

function useSourceCandidate(ctx, quarter, target, type, candidate) {
  const lesson = quarter.lessons.find(item => item.id === candidate.lessonId);
  if (type === "reading") {
    Object.assign(ctx.selection, target.selection(), {
      sourceReadingId: "", proposedReading: {
        role: "general-reading", type: ["pdf", "document"].includes(candidate.kind) ? "pdf" : "article",
        title: candidate.title, url: candidate.url, lessonNumber: lesson?.number, dayId: candidate.dayId,
        placements: [{ surface: "library" }, ...(lesson ? [{ surface: "study", lessonNumber: lesson.number,
          ...(candidate.dayId && { dayId: candidate.dayId }) }] : [])],
      },
    });
    ctx.render();
    document.getElementById("resource-editor")?.scrollIntoView({ block: "start" });
    return;
  }
  if (candidate.target === "introduction" || lesson) {
    const day = lesson?.days.find(item => item.id === candidate.dayId);
    void openContextImport(ctx, quarter, lesson, { originUrl: candidate.url, day, fromSources: true });
  } else {
    chooseAttachmentTarget(ctx, quarter, target, candidate.url);
  }
}

function sourceLink(address, label = "Abrir fuente") {
  return typeof address === "string" && /^https:\/\//.test(address)
    ? actionLink(label, address, "small secondary", { target: "_blank", rel: "noopener noreferrer" }) : null;
}

function lessonSource(ctx, quarter, lesson, day) {
  const origin = day.contentSource;
  const address = origin?.url ?? origin?.originUrl;
  return card("Fuentes de la lección", el("div", { class: "stack-compact" },
    origin ? el("p", { class: "wrap" }, origin.file ?? origin.name ?? origin.kind ?? "Fuente asignada",
      origin.location ? " · " + origin.location : "") : empty("Esta lectura del catálogo no tiene un origen individual registrado."),
    el("div", { class: "row" }, sourceLink(address),
      ctx.canEdit ? button("Cambiar la fuente de la lectura", { onClick: () => {
        void openContextImport(ctx, quarter, lesson, { day, fromSources: true });
      } }) : null),
    ctx.canEdit ? el("p", { class: "small muted" }, "Puedes usar un enlace, PDF, HTML, Markdown o texto.") : null),
  { caption: day.dayName + " · " + day.title });
}

function supplementalSources(ctx, quarter, lesson) {
  const types = new Set(["general-reading", "teacher-reading", "friday-reading", "complementary-book-reading"]);
  const existing = quarterResources(quarter).filter(item => types.has(item.role) && (!item.lessonNumber || item.lessonNumber === lesson.number));
  const current = ctx.selection.sourceReadingId === "" ? null
    : existing.find(item => item.id === ctx.selection.sourceReadingId) ?? existing.find(item => item.lessonNumber === lesson.number) ?? existing[0];
  const choice = select("complement", [["", "Nueva lectura"], ...existing.map(item => [item.id, item.title])], current?.id ?? "");
  choice.addEventListener("change", async () => {
    if (document.querySelector("form[data-cms-dirty='true']") &&
      !await confirmDialog("Cambiar lectura", "Hay datos sin guardar en el formulario abierto.", "Continuar")) {
      choice.value = current?.id ?? "";
      return;
    }
    ctx.selection.sourceReadingId = choice.value;
    ctx.selection.proposedReading = undefined;
    ctx.render();
  });
  return el("div", { class: "stack" }, card("Lecturas complementarias", el("div", { class: "stack-compact" },
    field("Elegir lectura", choice), sourceLink(current?.source?.originUrl ?? current?.source?.url))),
    ctx.canEdit ? resourceForm(ctx, quarter, { current, title: current ? "Editar fuente de lectura" : "Agregar lectura complementaria",
      initial: ctx.selection.proposedReading ?? { role: "general-reading", type: "article", lessonNumber: lesson.number },
      afterSave: current ? undefined : { sourceReadingId: undefined, proposedReading: undefined } }) : null);
}

function mediaSources(ctx, target, quarter, lesson, day, type) {
  const audio = type === "audio";
  const role = audio ? "daily-audio" : "weekly-presentation";
  const current = quarterResources(quarter).find(item => item.role === role && item.lessonNumber === lesson.number &&
    (!audio || item.dayId === day.id));
  const existing = current?.source?.url ?? current?.url ?? (audio ? day.audio?.url : "");
  const title = audio ? "Audio del día" : "Presentación de la semana";
  const automation = quarter.resourceAutomation ?? {};
  const historical = audio ? automation.audioDiscovery : automation.presentationDiscovery;
  const configured = automation.sourceIndexes?.[type];
  const mode = select("reviewMode", [["manual", "Solo cuando yo lo pida"], ["automatic", "Buscar periódicamente"]],
    configured?.mode ?? (configured ? "automatic" : "manual"),
    { disabled: !ctx.canEdit });
  const url = input("indexUrl", configured?.url ?? historical?.indexUrl ?? "", { type: "url", placeholder: "https://…", readonly: !ctx.canEdit });
  const hosts = input("hosts", configured?.extraHosts?.join(", "), { disabled: !ctx.canEdit });
  const result = el("div", { "aria-live": "polite" });
  const path = "media-source/" + quarter.id + "/" + type;
  async function showChecks() {
    const { history } = await ctx.draftRequest(path);
    const checks = history.filter(item => item.url === configured.url);
    if (!result.isConnected || !checks.length) return;
    const [last, ...earlier] = checks;
    const added = last.incorporated.length;
    result.replaceChildren(el("p", { class: "small muted" }, "Última revisión manual · " + formattedDate(last.at)),
      feedback(added ? "Se guardaron " + added + " material(es) en el borrador." : "La revisión terminó sin materiales nuevos.",
        added ? "success" : "info", [...last.incorporated, ...last.messages]),
      earlier.length ? el("details", { class: "disclosure" }, el("summary", {}, "Revisiones anteriores"),
        el("ul", { class: "list" }, earlier.map(item => el("li", {}, formattedDate(item.at) + " · " + item.incorporated.length + " incorporados")))) : null);
  }
  const review = configured && ctx.canEdit ? messageButton("Comprobar ahora", async () => {
    if (document.querySelector("form[data-cms-dirty='true']")) throw new Error("Guarda los cambios del formulario antes de comprobar la fuente.");
    result.replaceChildren(feedback("Buscando materiales en la fuente…"));
    try {
      const outcome = await ctx.draftRequest(path, { method: "POST" });
      await ctx.refreshDraft(result.isConnected, outcome.draft);
    } catch (error) { setFeedback(result, error); }
  }, { appearance: "small secondary" }) : null;
  const remove = configured && ctx.canEdit ? messageButton("Retirar fuente", async () => {
    if (!await confirmDialog("Retirar fuente", "Se retirará esta fuente al publicar. Los materiales guardados se conservan.", "Retirar")) return;
    await ctx.change("resource.index", { quarterId: quarter.id, type, url: "" }, "Fuente retirada del borrador.", { selection: target.selection() });
  }, { appearance: "quiet small" }) : null;
  if (configured) queueMicrotask(() => showChecks().catch(error => { if (result.isConnected) setFeedback(result, error); }));
  const form = bindForm(el("form", { class: "stack-compact" },
    field("Página o repositorio del trimestre", url),
    field("Forma de revisión", mode, { help: "La revisión periódica incorpora archivos identificados con certeza después de publicar esta fuente. Los elegidos por el editor se conservan." }),
    el("details", { class: "disclosure" }, el("summary", {}, "Dominios adicionales"),
      field("Dominios de los archivos", hosts, { help: "Si la fuente enlaza archivos en otro dominio, indica cuáles, separados por comas." })),
    !configured && historical ? el("p", { class: "small muted" }, "Este trimestre conserva su configuración histórica.") : null,
    el("div", { class: "row" }, ctx.canEdit ? button("Guardar fuente", { type: "submit", appearance: "secondary" }) : null, review, remove),
    configured && (configured.mode ?? "automatic") === "automatic" ? el("p", { class: "small muted" }, ctx.capabilities.sandbox
      ? "La copia local comprueba semanalmente las fuentes publicadas."
      : "GitHub comprueba las fuentes publicadas tres veces por semana.") : null, result),
  async data => ctx.change("resource.index", {
    quarterId: quarter.id, type, url: data.get("indexUrl"), mode: data.get("reviewMode"),
    extraHosts: String(data.get("hosts") ?? "").split(",").map(host => host.trim()).filter(Boolean),
  }, data.get("reviewMode") === "automatic" ? "Fuente guardada. La revisión periódica se activa al publicar."
    : "Fuente guardada. Ya puedes comprobarla.", { selection: target.selection() }));
  return el("div", { class: "stack" }, card(title, el("div", { class: "stack-compact" },
    el("p", {}, audio ? day.dayName + " · " + lessonLabel(lesson) : lessonLabel(lesson)),
    sourceLink(existing, "Abrir origen actual"),
    !current && !existing ? status("pending", "Sin material asignado") : null)),
  ctx.canEdit ? resourceForm(ctx, quarter, { fixedSlot: true, current, title: "Cambiar material",
    initial: { role, type, lessonNumber: lesson.number, dayId: audio ? day.id : undefined,
      title: audio ? day.audio?.title || "Audio · " + day.dayName : "Presentación · Lección " + lesson.number,
      url: !current && existing?.startsWith("https://") ? existing : undefined } }) : null,
  card("Fuente del trimestre", form));
}

export function usersView(ctx) {
  const list = el("div", { class: "stack" }, el("p", { class: "muted" }, "Cargando usuarios…"));
  async function load() {
    try {
      const { users = [] } = await ctx.request("users");
      if (!list.isConnected) return;
      list.replaceChildren(users.length ? el("ul", { class: "list" }, users.map(user => {
        const canChange = user.id !== ctx.user.id;
        const role = select("role", roles, user.role, { disabled: !canChange });
        const active = checkbox("active", "Cuenta activa", user.active !== false && user.active !== 0, { disabled: !canChange });
        const row = el("form", { class: "row" }, field("Permisos", role), active,
          canChange ? button("Guardar acceso", { type: "submit", appearance: "secondary small" }) : null);
        if (canChange) bindForm(row, async data => {
          await ctx.request("users/" + encodeURIComponent(user.id), {
            method: "PATCH", data: { role: data.get("role"), active: data.has("active") },
          });
          await load();
        });
        return el("li", { class: "row row-start row-between" },
          el("div", { class: "item-text" }, el("strong", {}, user.username),
            el("span", { class: "muted small" }, roleLabel(user.role))), row);
      })) : empty("No se encontraron cuentas."));
    } catch (error) {
      if (list.isConnected) setFeedback(list, error);
    }
  }
  const form = bindForm(el("form", { class: "stack-compact" },
    field("Usuario", input("username", "", { required: true, autocomplete: "off", minlength: 3, maxlength: 64, pattern: "[A-Za-z0-9][A-Za-z0-9_.\\-]{2,63}" }),
      { help: "Letras sin tildes, números, punto, guion o guion bajo." }),
    field("Contraseña inicial", input("password", "", { type: "password", required: true, minlength: 12, autocomplete: "new-password" }),
      { help: "Usa al menos 12 caracteres." }),
    field("Rol", select("role", roles, "editor")), button("Crear cuenta", { type: "submit" })),
  async (data, messages) => {
    await ctx.request("users", { method: "POST", data: Object.fromEntries(data) });
    form.reset();
    messages.replaceChildren(feedback("Cuenta creada.", "success"));
    await load();
  });
  queueMicrotask(load);
  return ctx.page("Usuarios y permisos", "Asigna acceso de edición, revisión o consulta.", el("div", { class: "grid-2" },
    card("Cuentas", list), card("Nueva cuenta", form)));
}
