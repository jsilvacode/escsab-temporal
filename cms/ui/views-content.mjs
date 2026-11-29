import {
  actionLink, area, bindForm, button, card, el, empty, field, input,
  readingPreview, referencesList, select, setFeedback, status, table, confirmDialog,
} from "./dom.mjs";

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
    if (document.querySelector("form[data-cms-dirty='true']") &&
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
  const { introduction: intro = {} } = quarter;
  const disabled = !ctx.canEdit;
  const details = el("div", { class: "form-grid" },
    field("Título", input("title", quarter.title, { disabled, required: true, maxlength: 160 })),
    field("Subtítulo", input("subtitle", quarter.subtitle, { disabled })),
    field("Rango visible", input("dateRange", quarter.dateRange, { disabled })),
    field("Portada", input("coverImage", quarter.coverImage, { disabled, placeholder: "/images/portada.jpg" })),
    field("Descripción", area("description", quarter.description, { disabled, rows: "3" }), { wide: true }),
    field("Autor de la introducción", input("author", intro.author, { disabled })),
    field("Subtítulo de la introducción", input("introSubtitle", intro.subtitle, { disabled })),
    field("Video de introducción", input("videoUrl", intro.videoUrl, { disabled })),
    field("Pie del video", input("videoCaption", intro.videoCaption, { disabled })));
  const form = el("form", { class: "stack-compact" }, details);
  if (ctx.canEdit) {
    form.append(button("Guardar trimestre", { type: "submit" }));
    bindForm(form, data => ctx.change("quarter.update", {
      quarterId: quarter.id, title: data.get("title"), subtitle: data.get("subtitle"),
      description: data.get("description"), dateRange: data.get("dateRange"), coverImage: data.get("coverImage"),
      introduction: { author: data.get("author"), subtitle: data.get("introSubtitle"),
        videoUrl: data.get("videoUrl"), videoCaption: data.get("videoCaption") },
    }, "Trimestre guardado."));
  }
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
      ? el("p", { class: "notice info small" }, "Este trimestre parcial se muestra solo en la copia de pruebas. No hace falta publicarlo ni activarlo para revisarlo.") : null,
    el("details", { class: "disclosure" }, el("summary", {}, "Editar información del trimestre"), form)), {
    caption: String(quarter.lessons?.length ?? 0) + " lecciones",
    action: button("Gestionar lecciones", { appearance: "small secondary", onClick: () => {
      Object.assign(ctx.selection, { year: quarter.year, quarterId: quarter.id });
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
  const scheduleForm = ctx.canEdit && !active && entry.status === "published" ? bindForm(el("form", { class: "stack-compact" },
    field("Fecha de activación", input("activationDate", ownSchedule ? schedule.date : "", {
      type: "date", required: true, min: ctx.live.today,
    }), { help: "Fecha de Chile. Publica la programación para que se aplique." }),
    button("Guardar programación", { appearance: "secondary", type: "submit" })),
  async data => {
    if (scheduledQuarter && !ownSchedule && !await confirmDialog("Reemplazar programación",
      "Se reemplazará la fecha de activación de «" + scheduledQuarter.title + "».", "Reemplazar")) return;
    return ctx.change("quarter.schedule", { quarterId: quarter.id, date: data.get("activationDate") }, "Programación guardada. Pulsa Publicar para confirmarla.");
  }) : null;
  const action = (label, message, operation, body) => button(label, {
    appearance: "secondary", onClick: async event => {
      const control = event.currentTarget;
      if (!await confirmDialog(label, message, "Confirmar")) return;
      control.disabled = true;
      try { await ctx.change(operation, { quarterId: quarter.id, ...body }, "Cambio guardado. Pulsa Publicar para aplicarlo."); }
      catch (error) { ctx.notify(error.message, "error"); }
      finally { control.disabled = false; }
    },
  });
  return card("Vigencia del sitio", el("div", { class: "stack-compact" },
    current ? el("p", {}, "Vigente ahora · " + current.title) : null,
    active && ctx.live.activeQuarterId !== quarter.id ? el("p", {}, "Este trimestre quedará vigente al publicar.") : null,
    scheduledQuarter ? el("p", {}, (scheduledOnSite ? "Programado" : "Programación en borrador") + " · " + schedule.date + " · " + scheduledQuarter.title) : null,
    ctx.canEdit && !active ? action("Activar manualmente", "«" + quarter.title + "» quedará en la portada al publicar.", "quarter.activate") : null,
    scheduleForm,
    ctx.canEdit && ownSchedule ? action("Cancelar programación", "Se retirará la fecha de activación de este trimestre.", "quarter.schedule", { date: "" }) : null,
    ctx.canEdit && !active && entry.status !== "published" ? el("p", { class: "small muted" }, "Para programarlo, selecciona Publicado en Visibilidad.") : null), {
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

export function lessonView(ctx) {
  const target = catalogTarget(ctx, { lessons: true, days: true });
  const quarter = ctx.draft.snapshot.quarters[target.quarter.value];
  const lesson = quarter?.lessons?.find(item => item.id === target.lesson.value);
  const activeDay = lesson?.days.find(day => day.id === target.day.value);
  watchCatalog(ctx, target);
  const importAction = ctx.canEdit && lesson ? button("Importar contenido", { appearance: "secondary", onClick: () => {
    Object.assign(ctx.selection, target.selection(), { importLevel: "week" });
    ctx.navigate("importar");
  } }) : null;
  const sections = el("div", { class: "stack" }, card("Elegir contenido", target.node),
    quarter ? quarterIntroduction(ctx, quarter) : null,
    lesson ? lessonDetails(ctx, quarter, lesson) : empty("Selecciona un año con trimestres o crea uno desde Años y trimestres."),
    activeDay ? editDay(ctx, quarter, lesson, activeDay) : null);
  return ctx.page("Lecciones y días", "", sections, importAction);
}

function imageUploadField(name, label, currentUrl, editable = true) {
  const picker = input(name, "", {
    type: "file", accept: ".png,.jpg,.jpeg,.gif,.webp", hidden: true, disabled: !editable, "aria-label": label,
  });
  const image = el("img", { class: "image-upload-preview", alt: "Vista previa de " + label, hidden: !currentUrl });
  if (currentUrl) image.src = currentUrl;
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
    node: el("div", { class: "field image-upload-field" },
      el("span", {}, label), preview, el("div", { class: "row" }, control, filename), picker, help),
    file: () => selected,
    dispose: () => { if (previewUrl) URL.revokeObjectURL(previewUrl); },
  };
}

async function uploadImage(ctx, file) {
  const data = new FormData();
  data.append("file", file, file.name);
  const response = await ctx.draftRequest("assets", { method: "POST", data });
  if (response.asset?.kind !== "image") throw new Error("El archivo seleccionado no se reconoce como una imagen compatible.");
  return response.asset.id;
}

function quarterIntroduction(ctx, quarter) {
  const editable = ctx.canEdit;
  const intro = quarter.introduction ?? {};
  const subtitle = input("introductionSubtitle", intro.subtitle ?? "", { disabled: !editable });
  const image = imageUploadField("introductionImage", "Adjuntar imagen de la introducción", intro.image, editable);
  const content = area("introductionText", quarter.description ?? "", {
    class: "editor-body", readonly: !editable, rows: "10",
  });
  const previewTitle = el("h3", {}, subtitle.value || "Introducción del trimestre");
  const preview = el("div", { class: "preview" }, previewTitle, readingPreview(content.value));
  const updatePreview = () => {
    previewTitle.textContent = subtitle.value || "Introducción del trimestre";
    preview.replaceChildren(previewTitle, ...readingPreview(content.value));
  };
  subtitle.addEventListener("input", updatePreview);
  content.addEventListener("input", updatePreview);
  const form = el("form", { class: "stack-compact" },
    field("Subtítulo", subtitle), image.node, field("Texto de la introducción", content, { wide: true }),
    el("div", { class: "stack-compact" }, el("h3", {}, "Vista previa"), preview,
      referencesList(intro.studyReferences ?? [])),
    editable ? button("Guardar introducción", { type: "submit" }) : null);
  if (editable) bindForm(form, async data => {
    const file = image.file();
    const imageAssetId = file ? await uploadImage(ctx, file) : undefined;
    const result = await ctx.change("quarter.update", {
      quarterId: quarter.id, description: data.get("introductionText"),
      introduction: { subtitle: data.get("introductionSubtitle"), ...(imageAssetId && { imageAssetId }) },
    }, "Introducción guardada.");
    image.dispose();
    return result;
  });
  return card("Introducción del trimestre", form, {
    caption: quarter.title,
    action: ctx.capabilities.staging ? actionLink("Ver en prueba", "/trimestres/" + quarter.id + "/", "small secondary", {
      target: "_blank", rel: "noopener",
    }) : null,
  });
}

function lessonDetails(ctx, quarter, lesson) {
  const image = imageUploadField("lessonImage", "Adjuntar carátula de la lección", lesson.image, ctx.canEdit);
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Título de la lección", input("title", lesson.title, { disabled: !ctx.canEdit, required: true })),
      field("Rango de fechas", input("dateRange", lesson.dateRange, { disabled: !ctx.canEdit })),
      field("Resumen", area("summary", lesson.summary, { rows: "2", disabled: !ctx.canEdit }), { wide: true })),
    image.node,
    ctx.canEdit ? button("Guardar ficha", { type: "submit", appearance: "secondary small" }) : null);
  if (ctx.canEdit) bindForm(form, async data => {
    const file = image.file();
    const imageAssetId = file ? await uploadImage(ctx, file) : undefined;
    const result = await ctx.change("lesson.update", {
      quarterId: quarter.id, lessonId: lesson.id, title: data.get("title"),
      dateRange: data.get("dateRange"), summary: data.get("summary"), ...(imageAssetId && { imageAssetId }),
    }, "Ficha de lección guardada.");
    image.dispose();
    return result;
  });
  return el("details", { class: "disclosure" }, el("summary", {}, "Ficha de la lección"), form);
}

function editDay(ctx, quarter, lesson, day) {
  const editable = ctx.canEdit;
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
      field("Referencia del versículo clave", verseRef),
      field("Texto del versículo clave", verseText, { wide: true })),
    field("Lectura", content, { help: "Acepta títulos, énfasis, citas y listas en Markdown." }),
    editable ? button("Guardar lectura", { type: "submit" }) : null);
  if (editable) bindForm(form, data => ctx.change("day.update", {
    quarterId: quarter.id, lessonId: lesson.id, dayId: day.id,
    title: data.get("title"), date: data.get("date"),
    keyVerseText: data.get("keyVerseText"), keyVerseReference: data.get("keyVerseReference"),
    contentMarkdown: data.get("contentMarkdown"),
  }, "Lectura guardada.", { selection: { quarterId: quarter.id, lessonId: lesson.id, dayId: day.id } }));
  const origin = day.contentSource;
  const provenance = origin ? el("div", { class: "notice wrap small" },
    "Origen: ", origin.name ?? origin.file ?? origin.originUrl ?? origin.url ?? origin.kind ?? "archivo importado",
    origin.location ? " · " + origin.location : "") : null;
  return el("div", { class: "editor-grid" },
    card(day.dayName ?? day.id, form, { caption: lessonLabel(lesson) }),
    el("div", { class: "stack" },
      card("Vista de lectura", el("div", { class: "stack-compact" }, versePreview, preview, provenance)),
      card("Referencias bíblicas", refs, { action: refsButton }),
      ctx.capabilities.staging ? actionLink("Ver esta lectura en la copia", `/trimestres/${quarter.id}/lecciones/${lesson.id}/${day.id}/`, "secondary", {
        target: "_blank", rel: "noopener",
      }) : null));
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

export function quarterResources(quarter) {
  const resources = new Map();
  function collect(items, fallbackLesson, fallbackDay) {
    for (const item of items ?? []) {
      resources.set(item.id, { ...item, lessonNumber: item.lessonNumber ?? fallbackLesson, dayId: item.dayId ?? fallbackDay });
    }
  }
  collect(quarter.resources);
  for (const lesson of quarter.lessons ?? []) {
    collect(lesson.resources, lesson.number);
    for (const day of lesson.days ?? []) collect(day.resources, lesson.number, day.id);
  }
  return [...resources.values()];
}

export function resourcesView(ctx) {
  const target = catalogTarget(ctx, { lessons: true, days: true });
  const quarter = ctx.draft.snapshot.quarters[target.quarter.value];
  watchCatalog(ctx, target, () => ({ resourceId: "", resourceNew: null, readingDate: "" }));
  const working = quarter ? [
    resourcesTable(ctx, quarter),
    pendingMaterials(ctx, quarter),
    ctx.canEdit ? resourceForm(ctx, quarter, { destination: target.selection() }) : null,
    readings(ctx, quarter),
  ] : empty("Crea un trimestre para organizar los recursos.");
  return ctx.page("Biblioteca y lecturas", "Organiza recursos por trimestre, lección y día.", el("div", { class: "stack" },
    card("Elegir destino", target.node), working));
}

function resourcesTable(ctx, quarter) {
  const list = quarterResources(quarter);
  const filter = select("filter", [["", "Todos los tipos"], ...resourceTypes], ctx.selection.resourceFilter ?? "");
  filter.addEventListener("change", () => {
    ctx.selection.quarterId = quarter.id;
    ctx.selection.resourceFilter = filter.value;
    ctx.render();
    document.querySelector("select[name=filter]")?.focus();
  });
  const rows = list.filter(item => !filter.value || item.type === filter.value)
    .map(item => [
      item.title,
      labelFrom(resourceTypes, item.type),
      labelFrom(resourceRoles, item.role),
      item.lessonNumber ? [item.lessonNumber, item.dayId ? " · " + labelFrom(dayNames, item.dayId) : ""] : "Trimestre",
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
      field("Filtro", filter),
      ctx.canEdit ? button("Nuevo recurso", { appearance: "secondary", lead: "plus", onClick: () => {
        ctx.selection.resourceId = "";
        ctx.selection.resourceNew = null;
        ctx.render();
        document.getElementById("resource-editor")?.scrollIntoView({ block: "start" });
      } }) : null),
    rows.length ? table(["Título", "Tipo", "Función", "Asignación", "Estado", ""], rows, { label: "Recursos del trimestre" }) : empty("No hay recursos para este filtro.")),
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

export function resourceForm(ctx, quarter, options = {}) {
  const selected = options.fixedSlot || options.initial ? options.current
    : quarterResources(quarter).find(resource => resource.id === ctx.selection.resourceId);
  const resource = selected ?? options.initial ?? ctx.selection.resourceNew ?? {};
  const title = options.title ?? (selected ? "Editar recurso" : "Nuevo recurso");
  const roleSelect = select("role", resourceRoles, resource.role ?? "general-attachment");
  const typeSelect = select("type", resourceTypes, resource.type ?? "attachment");
  const preferredLesson = quarter.lessons.find(lesson => lesson.id === options.destination?.lessonId);
  const lSelect = select("lessonNumber", [["", "Trimestre completo"], ...(quarter.lessons ?? []).map(item => [item.number, lessonLabel(item)])],
    resource.lessonNumber ?? "");
  const dSelect = select("dayId", [["", "Sin día asignado"], ...dayNames], resource.dayId ?? "");
  const placement = select("placement", [["quarter", "Todo el trimestre"], ["week", "Una semana"], ["day", "Un día"]],
    resource.role === "weekly-attachment" ? resource.dayId ? "day" : "week" : "quarter");
  const placementField = field("Mostrar material en", placement);
  const roleField = field("Función", roleSelect);
  const lessonField = field("Lección", lSelect);
  const dayField = field("Día", dSelect);
  const upload = input("file", "", { type: "file" });
  const url = input("url", resource.url === "#" ? "" : resource.url, { placeholder: "https://…" });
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
    placementField.hidden = !attachment;
    roleField.hidden = attachment;
    lessonField.hidden = attachment && placement.value === "quarter";
    dayField.hidden = attachment && placement.value !== "day";
    if (attachment) {
      roleSelect.value = placement.value === "quarter" ? "general-attachment" : "weekly-attachment";
      if (placement.value === "quarter") lSelect.value = "";
      else if (!lSelect.value && preferredLesson) lSelect.value = String(preferredLesson.number);
      if (placement.value !== "day") dSelect.value = "";
      else if (!dSelect.value && options.destination?.dayId) dSelect.value = options.destination.dayId;
    }
    lSelect.required = !["general-reading", "general-attachment", "complementary-book-reading"].includes(roleSelect.value);
    dSelect.required = roleSelect.value === "daily-audio" || attachment && placement.value === "day";
    articleField.hidden = typeSelect.value !== "article";
    articleText.disabled = articleField.hidden;
    const accept = { audio: ".mp3", ppt: ".pptx", pdf: ".pdf", article: ".html,.htm,.md,.markdown,.txt" }[typeSelect.value];
    if (accept) upload.setAttribute("accept", accept);
    else upload.removeAttribute("accept");
  };
  placement.addEventListener("change", sync);
  roleSelect.addEventListener("change", () => {
    if (roleSelect.value === "daily-audio") typeSelect.value = "audio";
    if (roleSelect.value === "weekly-presentation") typeSelect.value = "ppt";
    if (["general-attachment", "weekly-attachment"].includes(roleSelect.value)) typeSelect.value = "attachment";
    if (["friday-reading", "teacher-reading", "complementary-book-reading"].includes(roleSelect.value)) typeSelect.value = "article";
    sync();
  });
  typeSelect.addEventListener("change", () => {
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
      options.fixedSlot ? null : [field("Tipo", typeSelect), placementField, roleField, lessonField, dayField],
      field("Dirección del recurso", url, { help: "Pega un enlace HTTPS o carga un archivo." }),
      field("O cargar archivo", upload),
      articleField,
      field("Descripción", area("description", resource.description, { rows: "2" }), { wide: true })),
    sourceCheck,
    el("div", { class: "row" },
      button("Guardar recurso", { type: "submit" }),
      verify,
      selected ? removalButton(ctx, quarter, resource) : null)),
  async data => {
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
    return ctx.change("resource.upsert", {
      quarterId: quarter.id, id: resource.id, type: typeSelect.value, role: roleSelect.value,
      title: data.get("title"), description: data.get("description"), credit: data.get("credit"),
      url: address, assetId,
      lessonNumber: lSelect.value ? Number(lSelect.value) : null,
      dayId: dSelect.value || null,
    }, "Recurso guardado.", { selection: { resourceNew: null } });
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
    if (!await confirmDialog(label, "Se quitará «" + resource.title + "» de este borrador.", label)) return;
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
