import { inLibrary, quarterResourceList } from "../../src/lib/resourcePlacements.ts";
import {
  actionLink, area, bindForm, button, card, checkbox, el, empty, field, input,
  readingPreview, referencesList, select, setFeedback, status, table, confirmDialog, trackSubmission,
} from "./dom.mjs";
import { showEditorialPreview } from "./editorial-preview.mjs";
import { introductionDetails } from "../../src/data/siteAppearance.mjs";
import { openContextImport } from "./context-import.mjs";

export function catalogQuarters(ctx) {
  const registry = ctx.draft.snapshot.registry;
  return Object.values(ctx.draft.snapshot.quarters ?? {}).map(quarter => ({
    quarter, entry: registry.quarters?.find(item => item.id === quarter.id),
  })).sort((a, b) => b.quarter.year - a.quarter.year || b.quarter.quarterNumber - a.quarter.quarterNumber);
}

export function quarterLabel(quarter) {
  return String(quarter.year) + " Q" + quarter.quarterNumber + " · " + (quarter.title || "Sin título");
}

export function lessonLabel(lesson) {
  return "Lección " + lesson.number + (lesson.title ? " · " + lesson.title : "");
}

function catalogYears(ctx, quarters = catalogQuarters(ctx)) {
  return [...new Set([...(ctx.draft.snapshot.years ?? []), ...quarters.map(({ quarter }) => quarter.year)])].sort((a, b) => b - a);
}

export function catalogTarget(ctx, { lessons = true, days = false } = {}) {
  const quarters = catalogQuarters(ctx);
  const active = quarters.find(({ entry }) => entry?.catalog === ctx.draft.snapshot.registry.activeCatalog)?.quarter;
  const years = catalogYears(ctx, quarters);
  const yChoice = select("scopeYear", years);
  const qChoice = select("quarterId", []);
  const lChoice = select("lessonId", []);
  const dChoice = select("dayId", []);

  function options(control, rows, selected, unavailable) {
    const list = rows.length ? rows : [["", unavailable]];
    control.replaceChildren(...list.map(([id, name]) => el("option", { value: id }, name)));
    control.disabled = rows.length === 0;
    control.value = list.some(([id]) => String(id) === String(selected)) ? String(selected) : String(list[0][0]);
  }

  function updateDays(preferred = ctx.selection.dayId) {
    const lesson = ctx.draft.snapshot.quarters[qChoice.value]?.lessons.find(item => item.id === lChoice.value);
    options(dChoice, (lesson?.days ?? []).map(day => [day.id, day.dayName ?? day.id]), preferred, "Sin días");
  }

  function updateLessons(preferred = ctx.selection.lessonId, day = ctx.selection.dayId) {
    const quarter = ctx.draft.snapshot.quarters[qChoice.value];
    options(lChoice, (quarter?.lessons ?? []).map(lesson => [lesson.id, lessonLabel(lesson)]), preferred, "Sin lecciones");
    updateDays(day);
  }

  function updateQuarters(selection) {
    const available = quarters.filter(({ quarter }) => String(quarter.year) === yChoice.value);
    options(qChoice, available.map(({ quarter }) => [quarter.id, quarterLabel(quarter)]),
      selection.quarterId || active?.id, "Sin trimestres");
    updateLessons(selection.lessonId ?? "", selection.dayId ?? "");
  }

  function reset(selection) {
    const quarter = ctx.draft.snapshot.quarters[selection.quarterId];
    options(yChoice, years.map(year => [year, year]), quarter?.year ?? selection.year ?? active?.year, "Sin años");
    updateQuarters(selection);
  }

  yChoice.addEventListener("change", () => updateQuarters({}));
  qChoice.addEventListener("change", () => updateLessons("", ""));
  lChoice.addEventListener("change", () => updateDays(""));
  reset(ctx.selection);
  const node = el("div", { class: "catalog-scope" },
    field("Año", yChoice), field("Trimestre", qChoice), lessons ? field("Lección", lChoice) : null,
    days ? field("Día de la semana", dChoice) : null);
  return { node, year: yChoice, quarter: qChoice, lesson: lChoice, day: dChoice, updateLessons, updateDays, reset,
    selection: () => ({ year: Number(yChoice.value) || undefined, quarterId: qChoice.value, lessonId: lChoice.value, dayId: dChoice.value }) };
}

export function watchCatalog(ctx, target, resetExtra = () => ({})) {
  let current = target.selection();
  target.node.addEventListener("change", async event => {
    const next = target.selection();
    if (!await ctx.saveEditing() || document.querySelector("form[data-cms-dirty='true']") &&
      !await confirmDialog("Cambiar selección", "Hay datos sin guardar en el formulario abierto.", "Continuar")) {
      target.reset(current);
      event.target.focus();
      return;
    }
    Object.assign(ctx.selection, next, resetExtra());
    current = next;
    ctx.render();
    document.querySelector('.catalog-scope select[name="' + event.target.name + '"]')?.focus();
  });
}

export function calendarView(ctx) {
  const quarters = catalogQuarters(ctx);
  const target = catalogTarget(ctx, { lessons: false });
  const year = Number(target.year.value);
  const selected = quarters.find(({ quarter }) => quarter.id === target.quarter.value);
  const occupied = quarters.filter(({ quarter }) => quarter.year === year).map(({ quarter }) => quarter.quarterNumber);
  watchCatalog(ctx, target);
  const create = ctx.canEdit ? el("div", { class: "grid-2" }, yearForm(ctx),
    year && occupied.length < 4 ? quarterForm(ctx, year, occupied, quarters) : null) : null;
  const content = el("div", { class: "stack" }, card("Calendario", target.node),
    selected ? el("div", { class: "grid-2" }, quarterDetails(ctx, selected.quarter, selected.entry), activationForm(ctx, selected))
      : empty(year ? "Este año todavía no tiene trimestres." : "Agrega un año para comenzar."),
    create);
  return ctx.page("Años y trimestres", "", content);
}

function yearForm(ctx) {
  const form = bindForm(el("form", { class: "stack-compact" },
    field("Nuevo año", input("year", "", { type: "number", min: 1900, max: 2199, required: true, placeholder: "2027" })),
    button("Agregar año", { type: "submit", lead: "plus" })),
  data => ctx.change("year.create", { year: Number(data.get("year")) }, "Año agregado. Puedes crear su primer trimestre.",
    { selection: { year: Number(data.get("year")), quarterId: "", lessonId: "", dayId: "" } }));
  return el("details", { class: "card disclosure" }, el("summary", {}, "Nuevo año"), form);
}

function quarterForm(ctx, year, occupied, quarters) {
  const periods = [[1, "1 · Enero a marzo"], [2, "2 · Abril a junio"], [3, "3 · Julio a septiembre"], [4, "4 · Octubre a diciembre"]]
    .filter(([number]) => !occupied.includes(number));
  const periodChoice = select("quarterNumber", periods, periods[0][0]);
  const template = select("templateId", [["", "En blanco"], ...quarters.map(({ quarter }) => [quarter.id, quarterLabel(quarter)])]);
  const lessonCount = select("lessonCount", [[13, "13 lecciones"], [14, "14 lecciones"]], 13);
  const countField = field("Estructura", lessonCount);
  const start = input("startDate", "", { type: "date", required: true });
  const suggestStart = () => {
    const first = new Date(Date.UTC(year, (Number(periodChoice.value) - 1) * 3, 1));
    first.setUTCDate(1 - ((first.getUTCDay() + 1) % 7));
    start.value = first.toISOString().slice(0, 10);
  };
  periodChoice.addEventListener("change", suggestStart);
  template.addEventListener("change", () => { countField.hidden = Boolean(template.value); });
  suggestStart();
  const form = bindForm(el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Período", periodChoice),
      field("Título del trimestre", input("title", "", { required: true, maxlength: 160 })),
      field("Sábado de inicio", start),
      el("details", { class: "disclosure wide" }, el("summary", {}, "Ajustar estructura"),
        field("Estructura de otro trimestre", template), countField)),
    button("Crear trimestre", { type: "submit", lead: "plus" })),
  data => {
    const quarterNumber = Number(data.get("quarterNumber"));
    return ctx.change("quarter.create", {
      year, quarterNumber, title: data.get("title"), startDate: data.get("startDate"),
      templateId: data.get("templateId") || undefined, lessonCount: Number(data.get("lessonCount")),
    }, "Trimestre creado con sus lecciones y días.", { selection: { year, quarterId: year + "-q" + quarterNumber, lessonId: "", dayId: "" } });
  });
  return el("details", { class: "card disclosure", open: occupied.length === 0 }, el("summary", {}, "Nuevo trimestre de " + year), form);
}

function quarterDetails(ctx, quarter, entry) {
  const isActive = entry.catalog === ctx.draft.snapshot.registry.activeCatalog;
  const states = [["draft", "En preparación"], ["published", "Publicado"], ["archived", "Archivado"]];
  const legalStates = isActive ? states.slice(1, 2) : entry.status === "draft" ? states : states.slice(1);
  const visibility = select("status", legalStates, entry.status, { disabled: !ctx.canEdit || isActive });
  const statusForm = el("form", { class: "stack-compact" }, field("Visibilidad", visibility),
    ctx.canEdit && !isActive ? button("Guardar visibilidad", { appearance: "secondary", type: "submit" }) : null);
  if (ctx.canEdit && !isActive) bindForm(statusForm, data => ctx.change("quarter.status", {
    quarterId: quarter.id, status: data.get("status"),
  }, "Visibilidad guardada. Los cambios se aplicarán al publicar."));
  return card(quarterLabel(quarter), el("div", { class: "stack" }, statusForm,
    ctx.capabilities.staging && entry.status === "draft"
      ? el("p", { class: "notice info small" }, "Puedes revisar el borrador desde Mi trimestre y publicar sus piezas por separado en pruebas.") : null), {
    caption: String(quarter.lessons?.length ?? 0) + " lecciones",
    action: button("Abrir Mi trimestre", { appearance: "small secondary", onClick: () => {
      Object.assign(ctx.selection, { year: quarter.year, quarterId: quarter.id, section: "portada" });
      ctx.navigate("lecciones");
    } }),
  });
}

function activationForm(ctx, { quarter, entry }) {
  const registry = ctx.draft.snapshot.registry;
  const active = entry.catalog === registry.activeCatalog;
  const current = (ctx.live.quarters ?? []).find(item => item.id === ctx.live.activeQuarterId);
  const schedule = registry.scheduledActivation;
  const ownSchedule = schedule?.quarterId === quarter.id;
  const scheduledQuarter = schedule && ctx.draft.snapshot.quarters[schedule.quarterId];
  const scheduledOnSite = ctx.live.schedule?.date === schedule?.date && ctx.live.schedule?.quarterId === schedule?.quarterId;
  const scheduleForm = ctx.canEdit && !active && (entry.status === "published" || ctx.capabilities.staging && entry.status === "draft") ? bindForm(el("form", { class: "stack-compact" },
    field("Fecha de activación", input("activationDate", ownSchedule ? schedule.date : "", {
      type: "date", required: true, min: ctx.live.today,
    }), { help: "Fecha de Chile. Publica la programación para que se aplique." }),
    button("Guardar programación", { appearance: "secondary", type: "submit" })),
  async data => {
    if (scheduledQuarter && !ownSchedule && !await confirmDialog("Reemplazar programación",
      "Se reemplazará la fecha de activación de «" + scheduledQuarter.title + "».", "Reemplazar")) return;
    return ctx.change("quarter.schedule", { quarterId: quarter.id, date: data.get("activationDate") }, "Programación guardada. Revisa la pieza «Vigencia del trimestre» en Publicaciones.");
  }) : null;
  const action = (label, message, operation, body, appearance = "secondary", lead) => button(label, {
    appearance, lead, onClick: async event => {
      const control = event.currentTarget;
      if (!await confirmDialog(label, message, "Confirmar")) return;
      control.disabled = true;
      try { await ctx.change(operation, { quarterId: quarter.id, ...body }, "Cambio guardado. Ve a Publicaciones y marca «Vigencia del trimestre» para aplicarlo en línea."); }
      catch (error) { ctx.notify(error.message, "error"); }
      finally { control.disabled = false; }
    },
  });
  return card("Vigencia del sitio (portada)", el("div", { class: "stack-compact" },
    current ? el("p", {}, "En portada ahora · ", el("strong", {}, current.title)) : null,
    active && ctx.live.activeQuarterId === quarter.id ? el("div", { class: "stack-compact" },
      el("span", { class: "status green" }, "Este trimestre ya está en portada"),
      el("p", { class: "small muted" }, "Para poner otro trimestre primero en portada, selecciónalo arriba en Calendario.")) : null,
    active && ctx.live.activeQuarterId !== quarter.id ? el("p", { class: "notice success small" }, "Este trimestre quedará en portada al confirmar en Publicaciones.") : null,
    scheduledQuarter ? el("p", {}, (scheduledOnSite ? "Programado" : "Programación en borrador") + " · " + schedule.date + " · " + scheduledQuarter.title) : null,
    ctx.canEdit && !active ? action("Poner en portada principal", "«" + quarter.title + "» pasará a mostrarse primero en la portada al publicar la pieza «Vigencia del trimestre».", "quarter.activate", {}, "accent-soft", "checkCircle") : null,
    scheduleForm,
    ctx.canEdit && ownSchedule ? action("Cancelar programación", "Se retirará la fecha de activación de este trimestre.", "quarter.schedule", { date: "" }) : null,
    ctx.canEdit && !active && entry.status !== "published" && !ctx.capabilities.staging ? el("p", { class: "small muted" }, "Para programarlo, selecciona Publicado en Visibilidad.") : null), {
    action: button("Actualizar estado", { appearance: "small secondary", onClick: () => ctx.refresh() }),
  });
}

function dayText(day) {
  if (typeof day.contentMarkdown === "string") return day.contentMarkdown;
  return (day.contentBlocks ?? []).map(block => {
    if (block.type === "heading") return "### " + block.text;
    if (block.type === "quote") return "> " + block.text;
    if (block.type === "bible-reference") return block.reference?.display ?? "";
    if (block.type === "image") return block.alt ?? "";
    return block.text ?? "";
  }).filter(Boolean).join("\n\n");
}

const workspaceTabs = [["portada", "Portada del trimestre"], ["introduccion", "Introducción"], ["lecciones", "Lecciones"]];
const privateEditing = ctx => ctx.capabilities.browser && (ctx.capabilities.staging || ctx.capabilities.sandbox);

function previewControl(ctx, target) {
  return privateEditing(ctx) ? button("Ver vista previa", {
    lead: "eye", onClick: async event => {
      const control = event.currentTarget;
      control.disabled = true;
      try { await showEditorialPreview(ctx, target); }
      catch (error) { ctx.notify(error.message, "warn"); }
      finally { control.disabled = false; }
    },
  }) : null;
}

function importControl(ctx, quarter, lesson) {
  return ctx.canEdit && button("Importar contenido", { appearance: "secondary", lead: "import", onClick: () => {
    if (privateEditing(ctx)) return openContextImport(ctx, quarter, lesson);
    Object.assign(ctx.selection, { quarterId: quarter.id, lessonId: lesson?.id, importLevel: lesson ? "week" : "introduction" });
    ctx.navigate("importar");
  } });
}

export function lessonView(ctx) {
  const section = ctx.selection.section ?? "lecciones";
  const target = catalogTarget(ctx, { lessons: section === "lecciones" });
  const quarter = ctx.draft.snapshot.quarters[target.quarter.value];
  const lesson = quarter?.lessons?.find(item => item.id === target.lesson.value);
  const activeDay = lesson?.days.find(day => day.id === target.day.value);
  watchCatalog(ctx, target);
  if (!quarter) return ctx.page("Mi trimestre", "", el("div", { class: "stack" }, target.node,
    empty("Todavía no hay un trimestre en este año."), actionLink("Ir a Años y trimestres", "#calendario")));
  const choose = async (fields, focus) => {
    if (!await ctx.saveEditing()) return;
    if (document.querySelector("form[data-cms-dirty='true']") && !await confirmDialog(
      "Cambiar selección", "Hay datos sin guardar en el formulario abierto.", "Continuar sin guardar")) return;
    Object.assign(ctx.selection, target.selection(), fields);
    ctx.render();
    document.querySelector(focus)?.focus();
  };
  const tabs = el("nav", { class: "editorial-tabs", "aria-label": "Contenido del trimestre" },
    workspaceTabs.map(([id, label]) => button(label, { appearance: "editorial-tab",
      "data-section": id, "aria-current": id === section ? "page" : null,
      onClick: () => choose({ section: id }, '[data-section="' + id + '"]'),
    })));
  const reading = section === "lecciones" && lesson && activeDay;
  const title = section === "portada" ? quarter.title : section === "introduccion"
    ? quarter.introduction?.subtitle || "Introducción del trimestre" : lesson?.title || "Lecciones";
  const picture = section === "portada" ? quarter : section === "introduccion" ? quarter.introduction : lesson;
  const saved = ctx.draft.updatedAt ? new Intl.DateTimeFormat("es-CL", { hour: "2-digit", minute: "2-digit" })
    .format(new Date(ctx.draft.updatedAt)) : null;
  const cover = illustration(ctx, picture?.image ?? picture?.coverImage, picture?.imageAsset ?? picture?.coverImageAsset, title);
  const pieceId = quarter.id + "/" + (section === "portada" ? "portada" : section === "introduccion" ? "intro" : lesson?.id);
  const isPending = (ctx.pieces ?? []).some(item => item.id === pieceId);
  const inSite = (ctx.live.quarters ?? []).some(item => item.id === quarter.id);
  const statusLabel = inSite ? "Sin cambios pendientes" : "En preparación";
  const heading = el("header", { class: "editorial-title" },
    el("div", { class: "stack-compact" },
      el("span", { class: "eyebrow" }, reading ? "Lección " + lesson.number : workspaceTabs.find(([id]) => id === section)?.[1]),
      el("h1", {}, title),
      privateEditing(ctx) ? el("div", { class: "row" },
        el("span", { class: "saved-indicator", "data-draft-saved": "", "aria-live": "polite" }, "✓ Guardado en este navegador" + (saved ? " · " + saved : "")),
        el("span", { class: "status", "data-piece-id": pieceId, "data-piece-state": statusLabel }, isPending ? "Cambios privados" : statusLabel)) : null),
    cover);
  const controls = el("div", { class: "row editorial-actions" },
    previewControl(ctx, { quarterId: quarter.id, section, ...(reading && { lessonId: lesson.id, dayId: activeDay.id }) }),
    privateEditing(ctx) ? actionLink("Revisar para publicar", "#publicacion", "secondary accent-soft", { lead: "cloudCheck" }) : null);
  const hasReading = day => Boolean(day.contentMarkdown?.trim() || day.contentBlocks?.length);
  const dayButtons = reading ? el("nav", { class: "editorial-days", "aria-label": "Días de la lección" },
    lesson.days.map(day => {
      const done = hasReading(day);
      const btn = el("button", {
        type: "button", class: "button editorial-day", "data-day": day.id,
        "data-has-reading": String(done), "aria-current": day.id === activeDay.id ? "page" : null,
        onclick: () => choose({ dayId: day.id }, '[data-day="' + day.id + '"]'),
      }, el("span", { class: "day-dot", "aria-hidden": "true" }), el("span", {}, day.dayName));
      return btn;
    })) : null;
  const daySelectControl = reading ? select("editorialDayPicker", lesson.days.map(day => [
    day.id, (day.dayName ?? day.id) + (day.title ? " · " + day.title : "") + (hasReading(day) ? "" : " (pendiente)"),
  ]), activeDay.id, { "aria-label": "Elegir día de la lección" }) : null;
  if (daySelectControl) {
    daySelectControl.addEventListener("change", () => choose({ dayId: daySelectControl.value }, ".editorial-days-select select"));
  }
  const dayPicker = reading ? el("div", { class: "editorial-days-wrap" },
    dayButtons,
    el("div", { class: "editorial-days-select" }, field("Día de la lección", daySelectControl))) : null;
  const count = lesson?.days.filter(hasReading).length;
  return el("section", { class: "stack editorial-workspace", "aria-label": "Mi trimestre" }, target.node, tabs, heading,
    section === "portada" ? quarterCover(ctx, quarter) : section === "introduccion"
      ? el("div", { class: "stack" }, el("div", { class: "row" }, importControl(ctx, quarter)), quarterIntroduction(ctx, quarter))
      : reading ? el("div", { class: "stack" },
        el("div", { class: "row row-between section-bar" }, el("h2", {}, "Contenido de la lección"),
          el("div", { class: "row section-bar-tools" },
            el("span", { class: "status " + (count === lesson.days.length ? "green" : "blue") + " day-count-pill" },
              count + " de " + lesson.days.length + " días con lectura"),
            importControl(ctx, quarter, lesson))),
        dayPicker, editDay(ctx, quarter, lesson, activeDay), lessonDetails(ctx, quarter, lesson))
        : empty("Este trimestre todavía no tiene lecciones."),
    controls);
}

function illustration(ctx, url, asset, title) {
  if (!url) return null;
  const image = el("img", { class: "editorial-cover", src: url, alt: title, loading: "lazy" });
  if (asset && privateEditing(ctx)) void hydrateImage(ctx, image, asset);
  return image;
}

async function hydrateImage(ctx, img, asset) {
  try {
    const blob = await ctx.draftRequest("preview-image/" + asset.sha256);
    if (!img.isConnected) return;
    const url = URL.createObjectURL(blob);
    img.addEventListener("load", () => URL.revokeObjectURL(url), { once: true });
    img.addEventListener("error", () => URL.revokeObjectURL(url), { once: true });
    img.src = url;
  } catch {
    // For images downloaded with the site, keep the public path.
  }
}

export function imageUploadField(ctx, name, label, currentUrl, currentAsset, editable = true) {
  const picker = input(name, "", {
    type: "file", accept: ".png,.jpg,.jpeg,.gif,.webp", hidden: true, disabled: !editable, "aria-label": label,
  });
  const image = el("img", { class: "image-upload-preview", alt: "Vista previa de " + label, hidden: !currentUrl });
  if (currentUrl) image.src = currentUrl;
  if (currentAsset && privateEditing(ctx)) void hydrateImage(ctx, image, currentAsset);
  const preview = el("div", { class: "image-upload-preview-frame", hidden: !currentUrl }, image);
  const filename = el("span", { class: "small muted", "aria-live": "polite" },
    currentUrl ? "Imagen actual" : "Sin imagen asignada.");
  const help = el("small", { class: "muted" }, "PNG, JPG, GIF o WebP · máximo 32 MB");
  const control = button(label, { appearance: "secondary", disabled: !editable, onClick: () => picker.click() });
  let selected;
  let previewUrl;
  const resetPreview = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = undefined;
    if (currentUrl) {
      image.src = currentUrl;
      image.hidden = false;
      preview.hidden = false;
    } else {
      image.removeAttribute("src");
      preview.hidden = true;
    }
  };
  picker.addEventListener("change", () => {
    selected = picker.files?.[0] ?? null;
    if (!selected) return;
    if (selected.size > 32 * 1024 * 1024 || !/\.(?:png|jpe?g|gif|webp)$/i.test(selected.name)) {
      selected = null;
      picker.value = "";
      resetPreview();
      filename.textContent = "Elige una imagen PNG, JPG, GIF o WebP de hasta 32 MB.";
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(selected);
    image.src = previewUrl;
    image.hidden = false;
    preview.hidden = false;
    filename.textContent = selected.name;
  });
  return {
    file: () => picker.files?.[0],
    node: el("div", { class: "field image-upload-field" },
      el("span", {}, label), preview, el("div", { class: "row" }, control, filename), picker, help),
    saved(file, asset) {
      if (!file || selected !== file) return;
      currentUrl = asset?.url;
      selected = null;
      picker.value = "";
      if (asset && privateEditing(ctx)) void hydrateImage(ctx, image, asset).then(() => {
        if (previewUrl && !selected) URL.revokeObjectURL(previewUrl);
      });
    },
  };
}

export async function uploadImage(ctx, file) {
  const data = new FormData();
  data.append("file", file, file.name);
  const response = await ctx.draftRequest("assets", { method: "POST", data });
  if (response.asset?.kind !== "image") throw new Error("El archivo seleccionado no se reconoce como una imagen compatible.");
  return response.asset.id;
}

function restoreReadingButton(ctx, target) {
  const key = target.contentType === "quarter-introduction" ? target.quarterId + "/intro"
    : [target.quarterId, target.lessonId, target.dayId].join("/");
  if (!ctx.canEdit || !ctx.importVersions.includes(key)) return null;
  return button("Recuperar antes de la última importación", {
    appearance: "secondary small",
    onClick: async event => {
      const control = event.currentTarget;
      if (!await confirmDialog("Recuperar versión anterior",
        "Se recuperará la lectura de esta ficha tal como estaba antes de la última importación.", "Recuperar")) return;
      control.disabled = true;
      try {
        if (!await ctx.saveEditing()) return;
        const result = await ctx.lifecycle("restore-import", target);
        ctx.notify(result.missingImages ? "Lectura recuperada. Puedes adjuntar las imágenes pendientes desde la ficha." : "Versión anterior recuperada.");
      } catch (error) {
        ctx.notify(error.message, "error");
      } finally {
        control.disabled = false;
      }
    },
  });
}

function editReadingImages(ctx, target, images) {
  if (!privateEditing(ctx) || !images?.length) return null;
  const missing = images.filter(image => !image.asset).length;
  return el("details", { class: "card disclosure", open: missing > 0 },
    el("summary", {}, "Imágenes del texto" + (missing ? " · " + missing + (missing === 1 ? " pendiente" : " pendientes") : "")),
    el("ul", { class: "stack-compact list" }, images.map(image => {
      const picker = input("", "", { type: "file", accept: ".png,.jpg,.jpeg,.gif,.webp", hidden: true });
      const label = (image.asset ? "Cambiar " : "Adjuntar ") + image.name;
      const action = button(label, { appearance: "secondary small", onClick: () => picker.click() });
      const status = el("span", { class: "small muted", "aria-live": "polite" }, image.asset ? "Guardada" : "Pendiente");
      const preview = image.asset && el("img", { class: "inline-image-thumb", alt: "", hidden: true, src: image.asset.url });
      if (preview) void hydrateImage(ctx, preview, image.asset).then(() => { preview.hidden = false; });
      picker.addEventListener("change", () => {
        const file = picker.files[0];
        picker.value = "";
        if (!file) return;
        void trackSubmission(async () => {
          action.disabled = true;
          try {
            if (!await ctx.saveEditing()) return;
            status.textContent = "Guardando…";
            const assetId = await uploadImage(ctx, file);
            await ctx.change("reading-image.attach", { ...target, imageId: image.id, assetId }, "Imagen incorporada a la lectura.");
          } catch (error) {
            status.textContent = "La imagen sigue pendiente de cambio.";
            ctx.notify(error.message, "error");
          } finally {
            action.disabled = false;
          }
        });
      });
      return el("li", { class: "row" }, preview, el("strong", {}, image.name), status, ctx.canEdit ? [action, picker] : null);
    })));
}

function editorField(label, control, editable) {
  const insert = (prefix, suffix = "") => {
    const start = control.selectionStart;
    const end = control.selectionEnd;
    const selected = control.value.slice(start, end) || "Texto";
    control.focus();
    control.setRangeText(prefix + selected + suffix, start, end, "end");
    control.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const toolbar = el("div", { class: "editor-toolbar", role: "group", "aria-label": "Formato de " + label.toLowerCase() },
    [["Negrita", "**", "**"], ["Cursiva", "*", "*"], ["Subtítulo", "\n### "], ["Lista", "\n- "], ["Cita", "\n> "]]
      .map(([label, before, after]) => button(label, { appearance: "secondary small", onClick: () => insert(before, after) })));
  return el("div", { class: "stack-compact editor-text-field" }, editable ? toolbar : null, field(label, control));
}

function quarterCover(ctx, quarter) {
  const editable = ctx.canEdit;
  const image = imageUploadField(ctx, "coverFile", "Adjuntar portada del trimestre", quarter.coverImage, quarter.coverImageAsset, editable);
  let currentImageUrl = quarter.coverImage ?? "";
  const imageUrl = input("coverImage", currentImageUrl, { disabled: !editable });
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Título del trimestre", input("title", quarter.title, { required: true, disabled: !editable })),
      field("Período visible", input("dateRange", quarter.dateRange, { required: true, disabled: !editable })),
      field("Subtítulo", input("subtitle", quarter.subtitle ?? "", { disabled: !editable }), { wide: true }),
      field("Dirección de la portada", imageUrl),
      field("Texto alternativo de la portada", input("coverImageAlt", quarter.coverImageAlt ?? quarter.title, { disabled: !editable, maxlength: 180 })),
      field("Encuadre de la portada", select("coverPosition", [["", "Habitual"], ["top", "Parte superior"],
        ["center", "Centro"], ["bottom", "Parte inferior"]], quarter.coverPosition ?? "", { disabled: !editable }))),
    image.node, el("details", { class: "disclosure", open: Boolean(quarter.keyVerse) }, el("summary", {}, "Versículo de la portada"),
      field("Referencia", input("keyVerseReference", quarter.keyVerse?.reference?.display, { disabled: !editable, maxlength: 100 })),
      field("Texto del versículo", area("keyVerseText", quarter.keyVerse?.text, { disabled: !editable, rows: 3 }))),
    editable ? button("Guardar portada", { type: "submit", appearance: "secondary" }) : null);
  if (editable) bindForm(form, async (data, _, _event, { background }) => {
    const file = data.get("coverFile");
    const coverImageAssetId = file?.size ? await uploadImage(ctx, file) : undefined;
    const result = await ctx.change("quarter.update", {
      quarterId: quarter.id, title: data.get("title"), dateRange: data.get("dateRange"), subtitle: data.get("subtitle"),
      coverImageAlt: data.get("coverImageAlt"), coverPosition: data.get("coverPosition"),
      keyVerseReference: data.get("keyVerseReference"), keyVerseText: data.get("keyVerseText"),
      ...(!coverImageAssetId && data.get("coverImage") !== currentImageUrl && { coverImage: data.get("coverImage") }),
      ...(coverImageAssetId && { coverImageAssetId }),
    }, "Portada guardada.", { background });
    const savedQuarter = result.draft?.snapshot?.quarters[quarter.id];
    currentImageUrl = savedQuarter?.coverImage ?? "";
    if (coverImageAssetId && imageUrl.value === data.get("coverImage")) imageUrl.value = currentImageUrl;
    image.saved(file, savedQuarter?.coverImageAsset);
  }, { autosave: privateEditing(ctx) });
  return card("Portada del trimestre", form);
}

function quarterIntroduction(ctx, quarter) {
  const editable = ctx.canEdit;
  const intro = introductionDetails(quarter);
  const image = imageUploadField(ctx, "introductionImage", "Adjuntar imagen de la introducción", intro.image, intro.imageAsset, editable);
  const content = area("introductionText", quarter.description ?? "", { class: "editor-body", readonly: !editable, rows: 12 });
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Título de la introducción", input("introductionSubtitle", intro.subtitle ?? "", { disabled: !editable })),
      field("Autor", input("author", intro.author ?? "", { disabled: !editable, maxlength: 120 }))),
    editorField("Texto de la introducción", content, editable),
    field("Biografía del autor", area("authorBio", intro.authorBio ?? "", { disabled: !editable, rows: 3 })),
    image.node,
    field("Texto alternativo de la imagen", input("imageAlt", intro.imageAlt ?? "", { disabled: !editable, maxlength: 260 })),
    el("details", { class: "disclosure" }, el("summary", {}, "Video de presentación"),
      field("Dirección del video", input("videoUrl", intro.videoUrl ?? "", { disabled: !editable })),
      field("Pie del video", input("videoCaption", intro.videoCaption ?? "", { disabled: !editable }))),
    editable ? button("Guardar introducción", { type: "submit", appearance: "secondary" }) : null);
  if (editable) bindForm(form, async (data, _, _event, { background }) => {
    const file = data.get("introductionImage");
    const imageAssetId = file?.size ? await uploadImage(ctx, file) : undefined;
    const result = await ctx.change("quarter.update", {
      quarterId: quarter.id, description: data.get("introductionText"),
      introduction: { subtitle: data.get("introductionSubtitle"), author: data.get("author"), authorBio: data.get("authorBio"),
        imageAlt: data.get("imageAlt"), videoUrl: data.get("videoUrl"), videoCaption: data.get("videoCaption"), ...(imageAssetId && { imageAssetId }) },
    }, "Introducción guardada.", { background });
    image.saved(file, result.draft?.snapshot?.quarters[quarter.id]?.introduction?.imageAsset);
  }, { autosave: privateEditing(ctx) });
  return el("div", { class: "stack" }, card("Introducción", form, {
    action: restoreReadingButton(ctx, { quarterId: quarter.id, contentType: "quarter-introduction" }),
  }), editReadingImages(ctx, { quarterId: quarter.id }, intro.readingImages));
}

function lessonDetails(ctx, quarter, lesson) {
  const image = imageUploadField(ctx, "lessonImage", "Adjuntar carátula de la lección", lesson.image, lesson.imageAsset, ctx.canEdit);
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Título de la lección", input("title", lesson.title, { disabled: !ctx.canEdit, required: true })),
      field("Rango de fechas", input("dateRange", lesson.dateRange, { disabled: !ctx.canEdit })),
      field("Texto alternativo de la carátula", input("imageAlt", lesson.imageAlt ?? lesson.title, { disabled: !ctx.canEdit, maxlength: 180 }))),
    editorField("Resumen", area("summary", lesson.summary, { rows: "2", disabled: !ctx.canEdit }), ctx.canEdit),
    image.node,
    ctx.canEdit ? button("Guardar ficha", { type: "submit", appearance: "secondary" }) : null);
  if (ctx.canEdit) bindForm(form, async (data, _, _event, { background }) => {
    const file = data.get("lessonImage");
    const imageAssetId = file?.size ? await uploadImage(ctx, file) : undefined;
    const result = await ctx.change("lesson.update", {
      quarterId: quarter.id, lessonId: lesson.id, title: data.get("title"),
      dateRange: data.get("dateRange"), summary: data.get("summary"), imageAlt: data.get("imageAlt"),
      ...(imageAssetId && { imageAssetId }),
    }, "Ficha de lección guardada.", { background });
    image.saved(file, result.draft?.snapshot?.quarters[quarter.id]?.lessons.find(item => item.id === lesson.id)?.imageAsset);
  }, { autosave: privateEditing(ctx) });
  return el("details", { class: "card disclosure" }, el("summary", {}, "Ficha y carátula de la lección"), form);
}

function editDay(ctx, quarter, lesson, day) {
  const editable = ctx.canEdit;
  const image = imageUploadField(ctx, "dailyImageFile", "Adjuntar imagen del día", day.image, day.imageAsset, editable);
  let currentImageUrl = day.image ?? "";
  const imageUrl = input("image", currentImageUrl, { disabled: !editable });
  const content = area("contentMarkdown", dayText(day), { class: "editor-body", readonly: !editable, rows: "12" });
  const previewTitle = el("h3", {}, day.title || "Sin título");
  const preview = el("div", { class: "preview" }, previewTitle, readingPreview(content.value));
  const versePreview = el("div", { class: "preview", hidden: !day.keyVerse?.text },
    el("blockquote", {}, day.keyVerse?.text, day.keyVerse?.reference?.display ? " (" + day.keyVerse.reference.display + ")" : ""));
  const refs = el("div", { class: "stack-compact", "aria-live": "polite" },
    referencesList(day.studyReferences ?? []));
  const refsButton = button("Detectar referencias", { appearance: "secondary small", lead: "eye" });
  refsButton.addEventListener("click", async () => {
    refsButton.disabled = true;
    try {
      const response = await ctx.request("references", { method: "POST", data: { text: content.value } });
      if (refs.isConnected) refs.replaceChildren(referencesList(response.references));
    } catch (error) {
      if (refs.isConnected) setFeedback(refs, error);
    } finally {
      refsButton.disabled = false;
    }
  });
  const title = input("title", day.title, { readonly: !editable, required: true });
  const verseRef = input("keyVerseReference", day.keyVerse?.reference?.display, { readonly: !editable, placeholder: "Juan 3:16" });
  const verseText = area("keyVerseText", day.keyVerse?.text, { readonly: !editable, rows: "3" });
  const updateReading = () => {
    previewTitle.textContent = title.value.trim() || "Sin título";
    preview.replaceChildren(previewTitle, ...readingPreview(content.value));
    versePreview.hidden = !verseText.value.trim();
    versePreview.replaceChildren(el("blockquote", {}, verseText.value, verseRef.value ? " (" + verseRef.value + ")" : ""));
  };
  let timer;
  for (const control of [title, content, verseText, verseRef]) {
    control.addEventListener("input", () => {
      clearTimeout(timer);
      timer = setTimeout(updateReading, 180);
    });
  }
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Título del día", title), field("Fecha", input("date", day.date, { type: "date", readonly: !editable })),
      field("Subtítulo del día", input("subtitle", day.subtitle, { readonly: !editable, maxlength: 500 }), { wide: true }),
      field("Referencia del versículo clave", verseRef),
      field("Texto del versículo clave", verseText, { wide: true })),
    editorField("Lectura", content, editable),
    el("details", { class: "disclosure" }, el("summary", {}, "Imagen del día"),
      el("div", { class: "form-grid" },
        field("Dirección de la imagen del día", imageUrl),
        field("Texto alternativo de la imagen del día", input("imageAlt", day.imageAlt ?? "Imagen de lectura: " + day.title,
          { disabled: !editable, maxlength: 180 }))), image.node),
    editable ? button("Guardar lectura", { type: "submit" }) : null);
  if (editable) bindForm(form, async (data, _, _event, { background }) => {
    const file = data.get("dailyImageFile");
    const imageAssetId = file?.size ? await uploadImage(ctx, file) : undefined;
    const result = await ctx.change("day.update", {
      quarterId: quarter.id, lessonId: lesson.id, dayId: day.id,
      title: data.get("title"), subtitle: data.get("subtitle"), date: data.get("date"),
      keyVerseText: data.get("keyVerseText"), keyVerseReference: data.get("keyVerseReference"),
      contentMarkdown: data.get("contentMarkdown"),
      imageAlt: data.get("imageAlt"), ...(!imageAssetId && data.get("image") !== currentImageUrl && { image: data.get("image") }),
      ...(imageAssetId && { imageAssetId }),
    }, "Lectura guardada.", { background, selection: { quarterId: quarter.id, lessonId: lesson.id, dayId: day.id } });
    const savedDay = result.draft?.snapshot?.quarters[quarter.id]?.lessons.find(item => item.id === lesson.id)
      ?.days.find(item => item.id === day.id);
    currentImageUrl = savedDay?.image ?? "";
    if (imageAssetId && imageUrl.value === data.get("image")) imageUrl.value = currentImageUrl;
    image.saved(file, savedDay?.imageAsset);
  }, { autosave: privateEditing(ctx) });
  const origin = day.contentSource;
  const provenance = origin ? el("div", { class: "notice wrap small" },
    "Origen: ", origin.name ?? origin.file ?? origin.originUrl ?? origin.url ?? origin.kind ?? "archivo importado",
    origin.location ? " · " + origin.location : "") : null;
  return el("div", { class: "editor-grid" },
    el("div", { class: "stack" }, card(day.dayName ?? day.id, form, { caption: lessonLabel(lesson),
      action: restoreReadingButton(ctx, { quarterId: quarter.id, lessonId: lesson.id, dayId: day.id }),
    }), editReadingImages(ctx, { quarterId: quarter.id, lessonId: lesson.id, dayId: day.id }, day.readingImages)),
    el("div", { class: "stack" },
      card("Vista de lectura", el("div", { class: "stack-compact" }, versePreview, preview, provenance)),
      card("Referencias bíblicas", refs, { action: refsButton })));
}

const resourceTypes = [["audio", "Audio"], ["ppt", "Presentación"], ["pdf", "PDF"], ["article", "Artículo HTML"],
  ["video", "Video"], ["guide", "Guía"], ["commentary", "Comentario"], ["attachment", "Adjunto · descarga"]];
const resourceRoles = [["general-reading", "Material general"], ["daily-audio", "Audio del día"],
  ["weekly-presentation", "Presentación semanal"], ["friday-reading", "Lectura del viernes"],
  ["teacher-reading", "Material para maestros"], ["complementary-book-reading", "Libro complementario"],
  ["general-attachment", "Adjunto en la biblioteca"],
  ["weekly-attachment", "Adjunto de la semana"]];
const dayNames = [["sabado", "Sábado"], ["domingo", "Domingo"], ["lunes", "Lunes"], ["martes", "Martes"],
  ["miercoles", "Miércoles"], ["jueves", "Jueves"], ["viernes", "Viernes"]];
const bookNames = [
  "Génesis", "Éxodo", "Levítico", "Números", "Deuteronomio", "Josué", "Jueces", "Rut", "1 Samuel", "2 Samuel",
  "1 Reyes", "2 Reyes", "1 Crónicas", "2 Crónicas", "Esdras", "Nehemías", "Ester", "Job", "Salmos", "Proverbios",
  "Eclesiastés", "Cantares", "Isaías", "Jeremías", "Lamentaciones", "Ezequiel", "Daniel", "Oseas", "Joel", "Amós",
  "Abdías", "Jonás", "Miqueas", "Nahúm", "Habacuc", "Sofonías", "Hageo", "Zacarías", "Malaquías", "Mateo",
  "Marcos", "Lucas", "Juan", "Hechos", "Romanos", "1 Corintios", "2 Corintios", "Gálatas", "Efesios", "Filipenses",
  "Colosenses", "1 Tesalonicenses", "2 Tesalonicenses", "1 Timoteo", "2 Timoteo", "Tito", "Filemón", "Hebreos",
  "Santiago", "1 Pedro", "2 Pedro", "1 Juan", "2 Juan", "3 Juan", "Judas", "Apocalipsis",
];
const labelFrom = (items, value) => items.find(([id]) => id === value)?.[1] ?? value;

export const quarterResources = quarterResourceList;

export function resourcesView(ctx) {
  const target = catalogTarget(ctx, { lessons: false });
  const quarter = ctx.draft.snapshot.quarters[target.quarter.value];
  watchCatalog(ctx, target, () => ({ resourceId: "", resourceNew: null, readingDate: "", collectionFilter: "" }));
  const working = quarter ? [
    libraryCollectionsView(ctx, quarter),
    resourcesTable(ctx, quarter),
    pendingMaterials(ctx, quarter),
    ctx.canEdit ? resourceForm(ctx, quarter, { destination: target.selection() }) : null,
    readings(ctx, quarter),
  ] : empty("Crea un trimestre para organizar los recursos.");
  return ctx.page("Biblioteca y recursos", "Elige dónde aparece cada material.", el("div", { class: "stack" },
    card("Trimestre", target.node), working));
}

function collectionOptions(quarter) {
  return (quarter.libraryCollections ?? []).map(collection => [collection.id,
    collection.name + (collection.visible === false ? " (oculta)" : "")]);
}

function libraryCollectionsView(ctx, quarter) {
  const collections = quarter.libraryCollections ?? [];
  if (!ctx.canEdit) {
    const list = collections.length ? el("ol", { class: "list" }, collections.map(collection =>
      el("li", { class: "row row-between" }, el("strong", {}, collection.name),
        status(collection.visible === false ? "inactive" : "active", collection.visible === false ? "Oculta" : "Visible"))))
      : empty("La biblioteca usa la agrupación habitual.");
    return card("Colecciones de la biblioteca", list);
  }

  const rows = [];
  const list = el("ol", { class: "layout-list", "aria-label": "Orden de las colecciones" });
  const noCollections = empty("La biblioteca usa la agrupación habitual.");
  const markChanged = () => list.dispatchEvent(new Event("change", { bubbles: true }));
  const libraryCount = new Map();
  for (const resource of quarterResources(quarter)) {
    if (resource.collectionId) libraryCount.set(resource.collectionId, (libraryCount.get(resource.collectionId) ?? 0) + 1);
  }

  function renderRows() {
    list.replaceChildren(...rows.map(row => row.node));
    noCollections.hidden = rows.length > 0;
    for (const [index, row] of rows.entries()) {
      row.up.disabled = index === 0;
      row.down.disabled = index === rows.length - 1;
    }
    add.disabled = rows.length >= 24;
  }

  function move(row, offset) {
    const from = rows.indexOf(row);
    const next = from + offset;
    if (next < 0 || next >= rows.length) return;
    [rows[from], rows[next]] = [rows[next], rows[from]];
    renderRows();
    const control = offset < 0 ? row.up : row.down;
    (control.disabled ? row.name : control).focus();
    markChanged();
  }

  function addRow(collection) {
    const name = input("collection-name", collection.name, { required: true, maxlength: 80 });
    const visible = checkbox("collection-visible", "Visible", collection.visible !== false);
    const uses = libraryCount.get(collection.id) ?? 0;
    const row = { id: collection.id, name, visible: visible.querySelector("input") };
    row.up = button("↑", { appearance: "small secondary", "aria-label": "Subir colección", onClick: () => move(row, -1) });
    row.down = button("↓", { appearance: "small secondary", "aria-label": "Bajar colección", onClick: () => move(row, 1) });
    const remove = button("Quitar", { appearance: "small quiet", onClick: async () => {
      if (uses && !await confirmDialog("Quitar colección",
        "Sus materiales volverán a la agrupación habitual cuando guardes.", "Quitar colección")) return;
      const index = rows.indexOf(row);
      if (index === -1) return;
      rows.splice(index, 1);
      renderRows();
      markChanged();
      (rows[Math.min(index, rows.length - 1)]?.name ?? add).focus();
    } });
    row.node = el("li", { class: "layout-item" }, field("Nombre", name), visible,
      el("span", { class: "muted small" }, uses + (uses === 1 ? " material" : " materiales")),
      el("div", { class: "row" }, row.up, row.down, remove));
    rows.push(row);
    return row;
  }

  const add = button("Añadir colección", { appearance: "secondary small", lead: "plus", onClick: () => {
    const row = addRow({ id: "coleccion-" + crypto.randomUUID().slice(0, 12), name: "", visible: true });
    renderRows();
    row.name.focus();
    markChanged();
  } });
  collections.forEach(addRow);
  renderRows();
  const form = bindForm(el("form", { class: "stack-compact" }, list, noCollections,
    el("div", { class: "row" }, add, button("Guardar colecciones", { type: "submit" }),
      ctx.capabilities.browser ? button("Guardar y ver biblioteca", { type: "submit", name: "preview-collections", appearance: "secondary" }) : null)),
  async (_data, _messages, event) => {
    await ctx.change("library.collections", {
      quarterId: quarter.id,
      collections: rows.map(row => ({ id: row.id, name: row.name.value.trim(), visible: row.visible.checked })),
    }, "Colecciones guardadas.");
    if (event?.submitter?.name === "preview-collections") await showEditorialPreview(ctx, { quarterId: quarter.id, section: "biblioteca" });
  });
  return card("Colecciones de la biblioteca", form, { caption: "Elige el nombre, orden y visibilidad de cada grupo." });
}

function resourcesTable(ctx, quarter) {
  const list = quarterResources(quarter);
  const collections = collectionOptions(quarter);
  const byCollectionId = new Map(collections);
  const collectionGroup = item => byCollectionId.has(item.collectionId) ? item.collectionId : "#habitual";
  const filter = select("filter", [["", "Todos los tipos"], ...resourceTypes], ctx.selection.resourceFilter ?? "");
  const groups = [["", "Todas las colecciones"], ["#habitual", "Agrupación habitual"], ...collections];
  const selectedGroup = groups.some(([id]) => id === ctx.selection.collectionFilter) ? ctx.selection.collectionFilter : "";
  const collectionFilter = collections.length ? select("collectionFilter", groups, selectedGroup) : null;
  const widgets = ctx.draft.snapshot.site?.widgets ?? [];
  filter.addEventListener("change", () => {
    ctx.selection.quarterId = quarter.id;
    ctx.selection.resourceFilter = filter.value;
    ctx.render();
    document.querySelector("select[name=filter]")?.focus();
  });
  collectionFilter?.addEventListener("change", () => {
    ctx.selection.quarterId = quarter.id;
    ctx.selection.collectionFilter = collectionFilter.value;
    ctx.render();
    document.querySelector("select[name=collectionFilter]")?.focus();
  });
  const rows = list.filter(item => (!filter.value || item.type === filter.value)
    && (!collectionFilter?.value || collectionGroup(item) === collectionFilter.value))
    .map(item => [
      item.title,
      labelFrom(resourceTypes, item.type),
      inLibrary(item) ? byCollectionId.get(item.collectionId) ?? item.collection ?? "Habitual" : "—",
      item.placements?.map(place => placementLabel(place, widgets)).join(" · ") || (item.placements ? "Oculto" : "Ubicaciones habituales"),
      !item.url || item.url === "#" ? status("pending") : status("ready", "Disponible"),
      ctx.canEdit ? button("Editar", { appearance: "small secondary", onClick: () => {
        ctx.selection.resourceId = item.id;
        ctx.selection.quarterId = quarter.id;
        ctx.render();
        document.getElementById("resource-editor")?.scrollIntoView({ block: "start" });
      } }) : "—",
    ]);
  return card("Recursos", el("div", { class: "stack-compact" },
    el("div", { class: "row row-between" },
      el("div", { class: "row" }, field("Tipo", filter), collectionFilter ? field("Colección", collectionFilter) : null),
      ctx.canEdit ? button("Nuevo recurso", { appearance: "secondary", lead: "plus", onClick: () => {
        ctx.selection.resourceId = "";
        ctx.selection.resourceNew = null;
        ctx.render();
        document.getElementById("resource-editor")?.scrollIntoView({ block: "start" });
      } }) : null),
    rows.length ? table(["Título", "Tipo", "Colección", "Dónde aparece", "Estado", ""], rows, { label: "Recursos del trimestre" }) : empty("No hay recursos para este filtro.")),
  { caption: "Los audios y las presentaciones pueden quedar pendientes." });
}

function pendingMaterials(ctx, quarter) {
  const available = quarterResources(quarter).filter(resource => resource.url && resource.url !== "#");
  const linked = new Set(available.map(resource => [resource.role, resource.lessonNumber, resource.dayId ?? ""].join("/")));
  const groups = [];
  const viewSlot = (item, title) => el("li", { class: "row row-between" },
    el("span", {}, title), el("div", { class: "row" }, status("pending"),
      ctx.canEdit ? button("Completar", { appearance: "secondary small", onClick: () => {
        ctx.selection.resourceId = "";
        ctx.selection.resourceNew = { ...item, title };
        ctx.render();
        document.getElementById("resource-editor")?.scrollIntoView({ block: "start" });
      } }) : null));
  for (const lesson of quarter.lessons ?? []) {
    const rows = [];
    if (!linked.has("weekly-presentation/" + lesson.number + "/")) {
      rows.push(viewSlot({ lessonNumber: lesson.number, role: "weekly-presentation", type: "ppt" }, "Presentación · Lección " + lesson.number));
    }
    for (const day of lesson.days ?? []) {
      if ((!day.audio?.url || day.audio.url === "#") && !linked.has("daily-audio/" + lesson.number + "/" + day.id)) {
        rows.push(viewSlot({ lessonNumber: lesson.number, dayId: day.id, role: "daily-audio", type: "audio" },
          "Audio · " + (day.dayName ?? day.id) + " · Lección " + lesson.number));
      }
    }
    if (rows.length) groups.push(el("details", { class: "disclosure" },
      el("summary", {}, "Lección " + lesson.number + " · " + rows.length + (rows.length === 1 ? " pendiente" : " pendientes")),
      el("ul", { class: "list" }, rows)));
  }
  return card("Materiales pendientes", groups.length ? el("div", {}, groups) : empty("Todos los espacios de audio y PPT tienen material."),
    { caption: "Las lecciones pueden publicarse con estos espacios pendientes." });
}

function placementLabel(place, widgets = []) {
  if (place.surface === "library") return "Biblioteca";
  const widget = widgets.find(item => item.id === place.widgetId && item.type === "materials");
  const label = place.widgetId ? widget?.title ?? "Widget no disponible" : "Material de estudio";
  if (!place.lessonNumber) return label + " · Trimestre completo";
  const lesson = "Lección " + place.lessonNumber;
  return label + " · " + (place.dayId ? lesson + ", " + labelFrom(dayNames, place.dayId) : lesson + " completa");
}

function defaultPlacements(resource) {
  const { role, lessonNumber, dayId } = resource;
  const placement = { surface: "study", ...(lessonNumber && { lessonNumber }), ...(dayId && { dayId }) };
  const library = !resource.id || inLibrary(resource) ? [{ surface: "library" }] : [];
  if (role === "friday-reading" && lessonNumber) return [...library, { ...placement, dayId: "viernes" }];
  if (["daily-audio", "weekly-presentation", "weekly-attachment", "teacher-reading", "complementary-book-reading"].includes(role) && lessonNumber) {
    return [...library, placement];
  }
  return ["general-attachment", "weekly-attachment"].includes(role) ? [...library, { surface: "study" }] : library;
}

function placementEditor(ctx, quarter, resource, selected) {
  const previewEnabled = ctx.capabilities.browser;
  const allWidgets = (ctx.draft.snapshot.site?.widgets ?? []).filter(item => item.type === "materials");
  const availableWidgets = allWidgets.filter(item => !item.quarterId || item.quarterId === quarter.id);
  const starting = resource.placements ?? (resource.type ? defaultPlacements(resource) : [{ surface: "library" }]);
  const libraryLabel = checkbox("place-library", "Biblioteca del trimestre", starting.some(place => place.surface === "library"));
  const widgetLabel = checkbox("place-study", "Widget de estudio", starting.some(place => place.surface === "study"));
  const library = libraryLabel.querySelector("input");
  const widget = widgetLabel.querySelector("input");
  const modeLabel = selected && checkbox("place-custom", "Elegir ubicaciones", Boolean(selected.placements));
  const custom = modeLabel?.querySelector("input");
  const rows = el("div", { class: "stack-compact" });
  const summary = el("p", { class: "small muted", "aria-live": "polite" });
  const controls = el("div", { class: "stack-compact" }, libraryLabel, widgetLabel,
    el("div", { class: "stack-compact" }, rows));
  const locations = [];
  const libraryPreview = button("Guardar y ver biblioteca", { name: "preview-library", appearance: "small secondary", type: "submit" });
  const add = button("Añadir ubicación del widget", { appearance: "small secondary", onClick: () => {
    addLocation({ surface: "study", lessonNumber: quarter.lessons[0]?.number });
    locations.at(-1).element.querySelector("select").focus();
    add.dispatchEvent(new Event("change", { bubbles: true }));
  } });

  function current() {
    return [
      ...(library.checked ? [{ surface: "library" }] : []),
      ...(widget.checked ? locations.map(location => location.value()) : []),
    ];
  }

  function refresh() {
    const enabled = !custom || custom.checked;
    controls.hidden = !enabled;
    rows.hidden = add.hidden = !widget.checked;
    add.disabled = locations.length >= 31;
    const places = current();
    summary.textContent = enabled
      ? places.map(place => placementLabel(place, allWidgets)).join(" · ") || "El material quedará oculto."
      : "El recurso mantiene sus ubicaciones habituales.";
    libraryPreview.hidden = !previewEnabled || !(enabled ? library.checked : inLibrary(resource));
    for (const location of locations) {
      const inactive = !enabled || !widget.checked;
      location.widgetChoice.disabled = inactive;
      location.control.hidden = !previewEnabled || inactive;
      location.control.textContent = "Guardar y ver " + (location.value().dayId
        ? labelFrom(dayNames, location.value().dayId).toLowerCase()
        : location.value().lessonNumber ? "lección " + location.value().lessonNumber : "widget");
    }
  }

  function addLocation(place) {
    const scope = select("study-scope", [["quarter", "Todo el trimestre"], ["lesson", "Una lección"], ["day", "Solo un día"]],
      place.dayId ? "day" : place.lessonNumber ? "lesson" : "quarter");
    const widgetChoice = select("study-widget", [], "");
    let selectedWidget = place.widgetId ?? "";
    const widgetDestination = field("Widget", widgetChoice);
    const availability = el("p", { class: "small muted", hidden: true });
    const lessons = select("study-lesson", quarter.lessons.map(item => [item.number, lessonLabel(item)]),
      place.lessonNumber ?? quarter.lessons[0]?.number, { required: true });
    const days = select("study-day", [], "", { required: true });
    const lessonField = field("Lección del widget", lessons);
    const dayField = field("Día del widget", days);
    const sync = () => {
      const lesson = quarter.lessons.find(item => item.number === Number(lessons.value));
      const preferred = days.value || place.dayId;
      days.replaceChildren(...(lesson?.days ?? []).map(day => el("option", { value: day.id }, day.dayName)));
      if (lesson?.days.some(day => day.id === preferred)) days.value = preferred;
      lessonField.hidden = scope.value === "quarter";
      dayField.hidden = scope.value !== "day";
      lessons.disabled = lessonField.hidden;
      days.disabled = dayField.hidden;
      const options = availableWidgets.filter(item => scope.value !== "day" || !item.dayId || item.dayId === days.value);
      const unavailable = selectedWidget && !options.some(item => item.id === selectedWidget);
      const rows = [["", "Material de estudio"], ...options.map(item => [item.id, item.title +
        (item.dayId ? " · Solo " + labelFrom(dayNames, item.dayId) : "") + (item.enabled ? "" : " (oculto)")])];
      if (unavailable) rows.push([selectedWidget, "Widget no disponible"]);
      widgetChoice.replaceChildren(...rows.map(([value, title]) => el("option", { value }, title)));
      widgetChoice.value = selectedWidget;
      widgetDestination.hidden = options.length === 0 && !unavailable;
      availability.hidden = !unavailable;
      availability.textContent = "Esta ubicación se conserva. Elige otro widget para mostrar el material en ese destino.";
      const original = (place.widgetId ?? "") === selectedWidget && (place.lessonNumber ?? null) ===
        (scope.value === "quarter" ? null : Number(lessons.value)) && (place.dayId ?? "") === (scope.value === "day" ? days.value : "");
      widgetChoice.setCustomValidity(unavailable && !original ? "Elige un widget disponible para ese destino." : "");
      refresh();
    };
    const remove = button("Quitar ubicación", { appearance: "quiet small", onClick: () => {
      locations.splice(locations.indexOf(location), 1);
      location.element.remove();
      if (!locations.length) widget.checked = false;
      refresh();
      widget.focus();
      widget.dispatchEvent(new Event("change", { bubbles: true }));
    } });
    const preview = button("Guardar y ver widget", { type: "submit", appearance: "small secondary" });
    const location = {
      control: preview, widgetChoice,
      element: el("div", { class: "stack-compact" },
        el("div", { class: "form-grid" }, widgetDestination, field("Mostrar widget en", scope), lessonField, dayField),
        availability, el("div", { class: "row" }, preview, remove)),
      value: () => ({
        surface: "study", ...(scope.value !== "quarter" && { lessonNumber: Number(lessons.value) }),
        ...(scope.value === "day" && { dayId: days.value }),
        ...(selectedWidget && { widgetId: selectedWidget }),
      }),
    };
    locations.push(location);
    rows.append(location.element);
    for (const control of [scope, lessons, days]) control.addEventListener("change", sync);
    widgetChoice.addEventListener("change", () => { selectedWidget = widgetChoice.value; sync(); });
    sync();
  }

  controls.append(add);
  for (const place of starting.filter(place => place.surface === "study")) addLocation(place);
  widget.addEventListener("change", () => {
    if (widget.checked && !locations.length) addLocation({ surface: "study" });
    refresh();
  });
  library.addEventListener("change", refresh);
  custom?.addEventListener("change", refresh);
  refresh();

  return {
    element: el("fieldset", { class: "stack-compact" }, el("legend", {}, "Dónde aparece"), modeLabel, controls, summary),
    buttons: [libraryPreview],
    value: () => custom && !custom.checked ? selected.placements ? null : undefined : current(),
    preview: submitter => {
      if (submitter === libraryPreview) return { quarterId: quarter.id, section: "biblioteca" };
      const place = locations.find(item => item.control === submitter)?.value();
      if (place) {
        const lesson = quarter.lessons.find(item => item.number === place?.lessonNumber) ?? quarter.lessons[0];
        if (lesson) return { quarterId: quarter.id, lessonId: lesson.id,
          dayId: place.dayId ?? allWidgets.find(widget => widget.id === place.widgetId)?.dayId };
      }
    },
  };
}

export function resourceForm(ctx, quarter, options = {}) {
  const selected = options.fixedSlot || options.initial ? options.current
    : quarterResources(quarter).find(resource => resource.id === ctx.selection.resourceId);
  const resource = selected ?? options.initial ?? ctx.selection.resourceNew ?? {};
  const title = options.title ?? (selected ? "Editar recurso" : "Nuevo recurso");
  const roleSelect = select("role", resourceRoles, resource.role ?? "general-attachment");
  const typeSelect = select("type", resourceTypes, resource.type ?? "attachment");
  const lSelect = select("lessonNumber", [["", "Trimestre completo"], ...(quarter.lessons ?? []).map(item => [item.number, lessonLabel(item)])],
    resource.lessonNumber ?? "");
  const dSelect = select("dayId", [["", "Sin día asignado"], ...dayNames], resource.dayId ?? "");
  const roleField = field("Función", roleSelect);
  const lessonField = field("Lección", lSelect);
  const dayField = field("Día", dSelect);
  const upload = input("file", "", { type: "file" });
  const url = input("url", resource.url === "#" ? "" : resource.url, { placeholder: "https://…" });
  const locations = !options.fixedSlot && placementEditor(ctx, quarter, resource, selected);
  const availableCollections = collectionOptions(quarter);
  const collection = select("collectionId", [["", "Agrupación habitual"], ...availableCollections], resource.collectionId ?? "");
  const collectionField = field("Colección en biblioteca", collection);
  collectionField.hidden = availableCollections.length === 0;
  const legacyName = input("collection", resource.collection, { maxlength: 80 });
  const legacyField = field(availableCollections.length ? "Nombre de agrupación habitual" : "Colección en biblioteca",
    legacyName, { help: availableCollections.length ? "Opcional." : "Puedes crear y ordenar grupos desde Colecciones de la biblioteca." });
  function syncCollection() { legacyField.hidden = legacyName.disabled = Boolean(collection.value); }
  collection.addEventListener("change", syncCollection);
  syncCollection();
  const sourceCheck = el("div", { "aria-live": "polite", hidden: true });
  const verify = ctx.capabilities.browser ? button("Comprobar enlace", { appearance: "small secondary", onClick: async event => {
    const control = event.currentTarget;
    control.disabled = true;
    sourceCheck.hidden = false;
    sourceCheck.textContent = "Consultando la fuente…";
    try {
      const result = await ctx.request("source/check", { method: "POST", data: { url: url.value.trim() } });
      sourceCheck.textContent = "El enlace responde · " + (result.contentType || "Archivo disponible");
    } catch (error) {
      setFeedback(sourceCheck, error);
    } finally {
      control.disabled = false;
    }
  } }) : null;
  const articleText = area("article", "", { rows: "3" });
  const articleField = field("O redactar el artículo", articleText, { wide: true, help: "Se acepta texto o Markdown." });
  const sync = () => {
    const attachment = typeSelect.value === "attachment";
    roleField.hidden = attachment;
    lessonField.hidden = !["friday-reading", "teacher-reading", "weekly-presentation", "daily-audio"].includes(roleSelect.value);
    dayField.hidden = roleSelect.value !== "daily-audio";
    lSelect.required = !lessonField.hidden;
    dSelect.required = !dayField.hidden;
    if (!lessonField.hidden && !lSelect.value && quarter.lessons.length > 0) lSelect.value = String(quarter.lessons[0].number);
    articleField.hidden = typeSelect.value !== "article";
    articleText.disabled = articleField.hidden;
    const accept = { audio: ".mp3", ppt: ".pptx", pdf: ".pdf", article: ".html,.htm,.md,.markdown,.txt" }[typeSelect.value];
    if (accept) upload.setAttribute("accept", accept);
    else upload.removeAttribute("accept");
  };
  roleSelect.addEventListener("change", () => {
    if (roleSelect.value === "daily-audio") typeSelect.value = "audio";
    if (roleSelect.value === "weekly-presentation") typeSelect.value = "ppt";
    if (["general-attachment", "weekly-attachment"].includes(roleSelect.value)) typeSelect.value = "attachment";
    if (["friday-reading", "teacher-reading", "complementary-book-reading"].includes(roleSelect.value)) typeSelect.value = "article";
    sync();
  });
  let typeChosen = Boolean(resource.type);
  upload.addEventListener("change", () => {
    if (typeChosen) return;
    const extension = upload.files[0]?.name.split(".").at(-1).toLowerCase();
    const guessedType = { pdf: "pdf", pptx: "ppt", mp3: "audio", html: "article", htm: "article", md: "article", markdown: "article", txt: "article" }[extension];
    if (guessedType) {
      typeSelect.value = guessedType;
      typeSelect.dispatchEvent(new Event("change"));
      typeChosen = false;
    }
  });
  typeSelect.addEventListener("change", () => {
    typeChosen = true;
    if (typeSelect.value === "attachment" && !["weekly-attachment", "general-attachment"].includes(roleSelect.value)) roleSelect.value = "general-attachment";
    if (typeSelect.value === "audio") roleSelect.value = "daily-audio";
    if (typeSelect.value === "ppt") roleSelect.value = "weekly-presentation";
    if (!["attachment", "audio", "ppt"].includes(typeSelect.value) && ["weekly-attachment", "general-attachment", "weekly-presentation", "daily-audio"].includes(roleSelect.value)) roleSelect.value = "general-reading";
    sync();
  });
  sync();
  const form = bindForm(el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Título", input("title", resource.title, { required: true, maxlength: 180 })),
      field("Crédito o atribución", input("credit", resource.source?.credit ?? resource.source?.provider ?? "", { maxlength: 180 })),
      options.fixedSlot ? null : [
        field("Tipo", typeSelect), roleField, lessonField, dayField,
        field("Imagen del recurso", input("thumbnail", resource.thumbnail, { placeholder: "https://… o /images/…" })),
        field("Texto alternativo de la imagen", input("thumbnailAlt", resource.thumbnailAlt, { maxlength: 180 })),
        collectionField, legacyField,
      ],
      field("Dirección del recurso", url, { help: "Pega un enlace HTTPS o carga un archivo." }),
      field("O cargar archivo", upload),
      articleField,
      field("Descripción", area("description", resource.description, { rows: "2" }), { wide: true })),
    sourceCheck,
    locations ? locations.element : null,
    el("div", { class: "row" },
      button("Guardar recurso", { type: "submit" }),
      locations ? locations.buttons : null,
      verify,
      selected ? removalButton(ctx, quarter, resource) : null)),
  async (data, _messages, event) => {
    const preview = locations && locations.preview(event?.submitter);
    const previousIds = new Set(quarterResources(quarter).map(item => item.id));
    const file = data.get("file");
    const article = String(data.get("article") ?? "").trim();
    const enteredUrl = String(data.get("url") ?? "").trim();
    const hasFile = file instanceof File && file.size > 0;
    let assetId;
    if (hasFile && article) throw new Error("Elige un archivo o un artículo redactado para este recurso.");
    const articleLink = ctx.capabilities.browser && typeSelect.value === "article" &&
      enteredUrl.startsWith("https://") && enteredUrl !== selected?.url && !hasFile && !article;
    if (hasFile || article || articleLink) {
      const uploadData = new FormData();
      if (article) {
        uploadData.append("article", article);
        uploadData.append("name", "articulo.md");
      } else if (articleLink) {
        uploadData.append("asArticle", "true");
        uploadData.append("sourceUrl", enteredUrl);
      } else {
        uploadData.append("file", file);
        if (typeSelect.value === "attachment") uploadData.append("asAttachment", "true");
        if (typeSelect.value === "article") uploadData.append("asArticle", "true");
      }
      const response = await ctx.draftRequest("assets", { method: "POST", data: uploadData });
      assetId = response.asset.id;
    }
    const address = assetId ? "" : enteredUrl;
    if (!address && !assetId) throw new Error("Agrega un archivo, una URL o una ruta pública. Si el material semanal aún no existe, su espacio seguirá pendiente.");
    const slots = ["weekly-attachment", "weekly-presentation", "daily-audio", "teacher-reading", "friday-reading"];
    const needsLesson = slots.includes(roleSelect.value);
    const lessonNumber = needsLesson && lSelect.value ? Number(lSelect.value) : resource.lessonNumber ?? null;
    const dayId = roleSelect.value === "daily-audio" && dSelect.value ? dSelect.value : resource.dayId ?? null;
    const placements = locations ? locations.value() : undefined;
    await ctx.change("resource.upsert", {
      quarterId: quarter.id, id: resource.id, type: typeSelect.value, role: roleSelect.value,
      title: data.get("title"), description: data.get("description"), credit: data.get("credit"),
      url: address, assetId, editorSelected: true,
      lessonNumber, dayId,
      ...(placements !== undefined && { placements }),
      ...(data.has("collection") && { collection: data.get("collection") }),
      ...(data.has("collectionId") && { collectionId: data.get("collectionId") }),
      ...(data.has("thumbnail") && { thumbnail: data.get("thumbnail"), thumbnailAlt: data.get("thumbnailAlt") }),
    }, "Recurso guardado.", { selection: snapshot => ({
      ...options.afterSave, resourceNew: null, resourceId: resource.id ?? quarterResources(snapshot.quarters[quarter.id])
        .find(item => !previousIds.has(item.id))?.id ?? "",
    }) });
    if (preview) await showEditorialPreview(ctx, preview);
  });
  const section = card(title, form, { caption: resource.id });
  section.id = "resource-editor";
  return section;
}

function removalButton(ctx, quarter, resource) {
  const optional = ["daily-audio", "weekly-presentation"].includes(resource.role);
  const label = optional ? "Dejar pendiente" : "Eliminar recurso";
  return button(label, { appearance: "danger", onClick: async event => {
    const control = event.currentTarget;
    const destinations = resource.placements?.map(place => placementLabel(place, ctx.draft.snapshot.site?.widgets ?? []));
    const impact = destinations?.length ? " Aparece en " + destinations.join(", ") + "." : "";
    if (!await confirmDialog(label, "Se quitará «" + resource.title + "» de este borrador." + impact, label)) return;
    control.disabled = true;
    try {
      await ctx.change("resource.remove", { quarterId: quarter.id, id: resource.id },
        "Recurso eliminado del borrador.", { selection: { resourceId: "" } });
    } catch (error) {
      ctx.notify(error.message, "error");
    } finally {
      control.disabled = false;
    }
  } });
}

export function readings(ctx, quarter, defaultDate) {
  const readings = quarter.reavivados ?? [];
  const date = ctx.selection.readingDate ?? defaultDate;
  const selected = readings.find(item => item.date === date);
  const rows = readings.slice().sort((a, b) => a.date.localeCompare(b.date)).map(item =>
    [item.date, item.reading, ctx.canEdit ? button("Editar", { appearance: "small secondary", onClick: () => {
      ctx.selection.readingDate = item.date;
      ctx.render();
      document.getElementById("reading-editor")?.scrollIntoView({ block: "start" });
    } }) : "—"]);
  const form = ctx.canEdit ? bindForm(el("form", { class: "stack-compact", id: "reading-editor" },
    el("div", { class: "form-grid" },
      field("Fecha", input("date", date, { type: "date", required: true })),
      field("Lectura", input("reading", selected?.reading, { placeholder: "Ej. Salmos 23", required: true })),
      field("Libro", select("bookId", [["", "Sin enlace bíblico"], ...bookNames.map((book, i) => [i + 1, book])],
        selected?.bookId ?? "")),
      field("Capítulo", input("chapter", selected?.chapter, { type: "number", min: 1, max: 150 }))),
    el("div", { class: "row" }, button("Guardar lectura extra", { type: "submit", appearance: "secondary" }),
      selected ? button("Nueva lectura", { appearance: "quiet", onClick: () => {
        ctx.selection.readingDate = "";
        ctx.render();
      } }) : null)),
  data => ctx.change("reading.upsert", {
    quarterId: quarter.id, date: data.get("date"), reading: data.get("reading"),
    bookId: data.get("bookId") ? Number(data.get("bookId")) : undefined,
    chapter: data.get("chapter") ? Number(data.get("chapter")) : undefined,
  }, "Lectura extra guardada.")) : null;
  return card("Lecturas extra · Reavivados", el("div", { class: "stack" }, form,
    readings.length ? el("details", { class: "disclosure" }, el("summary", {}, "Lecturas registradas (" + readings.length + ")"),
      table(["Fecha", "Lectura", ""], rows, { label: "Lecturas de Reavivados" })) : empty("Sin lecturas extra registradas en este trimestre.")));
}
