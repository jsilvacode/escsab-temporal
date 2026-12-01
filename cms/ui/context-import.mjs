import { automaticImportAssignments } from "../lib/lesson-import.mjs";
import { area, bindForm, button, checkbox, el, feedback, field, input, select, trackSubmission } from "./dom.mjs";

const fieldStatus = {
  add: "Nuevo en el borrador",
  replace: "Cambió en el archivo",
  keep: "Se conserva tu edición",
  conflict: "Cambió en el archivo y en el borrador",
};

function reviewFields(rows) {
  const picks = [];
  const content = rows.map(row => {
    if (!row.fields.length) return el("li", {}, row.label + " · Sin cambios");
    return el("li", { class: "stack-compact" }, el("strong", {}, row.label),
      row.fields.map(change => {
        const choice = change.kind === "conflict" && checkbox("", "Usar el archivo para «" + change.label.toLowerCase() + "»");
        if (choice) picks.push({ key: row.key, field: change.name, control: choice.querySelector("input") });
        return el("details", { class: "disclosure import-difference" },
          el("summary", {}, change.label + " · " + fieldStatus[change.kind]),
          el("div", { class: "grid-2" },
            el("div", {}, el("h4", {}, "Tu borrador"), el("pre", {}, change.before || "Vacío")),
            el("div", {}, el("h4", {}, "Archivo nuevo"), el("pre", {}, change.after || "Vacío"))),
          choice);
      }));
  });
  return {
    nodes: el("ul", { class: "list stack-compact" }, content),
    choices() {
      const selected = new Map();
      for (const { key, field, control } of picks) {
        if (!control.checked) continue;
        if (!selected.has(key)) selected.set(key, []);
        selected.get(key).push(field);
      }
      return [...selected].map(([key, fields]) => ({ key, fields }));
    },
  };
}

function repairDays(job, lesson, target, selected) {
  const used = new Set(selected.map(item => [item.item, item.fragment].join("/")));
  const pending = lesson.days.filter(day => !selected.some(item => item.dayId === day.id));
  const options = new Map();
  for (const [item, entry] of job.items.entries()) {
    for (const [fragment, part] of (entry.result?.fragments ?? []).entries()) {
      const id = item + "/" + fragment;
      if (!used.has(id) && part.text?.trim() && !part.warnings?.length && part.suggestedContentType !== "quarter-introduction") {
        options.set(id, { item, fragment, part });
      }
    }
  }
  if (!pending.length || !options.size) return null;
  const fields = pending.map(day => {
    const matchDate = ([, { part }]) => part.suggestedDate
      ? part.suggestedDate === day.date : Boolean(part.suggestedMonthDay && part.suggestedMonthDay === day.date?.slice(-5));
    const dateMatches = [...options].filter(matchDate);
    const names = [...options].map(([id, { part }]) => [
      id, [...new Set([part.sourceDateLabel, part.title, part.location].filter(Boolean))].slice(0, 2).join(" · ") || "Sección " + id,
    ]);
    const control = select("", [["", "Dejar pendiente"], ...names], dateMatches.length === 1 ? dateMatches[0][0] : "");
    return { day, control, node: field(day.dayName, control, { help: "Se conservará la fecha del trimestre." }) };
  });
  return {
    nodes: el("fieldset", { class: "stack-compact" }, el("legend", {}, "Resolver días pendientes"), fields.map(item => item.node)),
    assignments() {
      const chosen = new Set();
      const result = fields.flatMap(({ day, control }) => {
        const match = options.get(control.value);
        if (!match) return [];
        if (chosen.has(control.value)) throw new Error("Una sección del archivo solo puede ocupar un día.");
        chosen.add(control.value);
        const { item, fragment, part } = match;
        return [{ item, fragment, quarterId: target.quarterId, lessonId: target.lessonId,
          dayId: day.id, date: day.date, title: part.title, contentMarkdown: part.text }];
      });
      return [...selected, ...result];
    },
  };
}

export async function openContextImport(ctx, quarter, lesson, { originUrl, day, fromSources = false, analyzed } = {}) {
  if (!await ctx.saveEditing()) return;
  const target = {
    year: quarter.year, quarterId: quarter.id, level: day ? "day" : lesson ? "week" : "quarter",
    element: day ? "day" : lesson ? "lesson" : "introduction",
    ...(lesson && { lessonId: lesson.id }), ...(day && { dayId: day.id }),
  };
  const title = day ? "Importar " + day.dayName.toLowerCase() : lesson ? "Importar lección " + lesson.number : "Importar introducción";
  const originalFocus = document.activeElement;
  const method = select("source", [["file", "Adjuntar archivo"], ["url", "Pegar una dirección web"], ["text", "Pegar texto"]], originUrl ? "url" : "file");
  const file = input("files", "", { type: "file", accept: ".html,.htm,.md,.markdown,.txt,.pdf", required: true });
  const attachedImages = input("readingImages", "", { type: "file", multiple: true, accept: ".png,.jpg,.jpeg,.gif,.webp" });
  const attachedImagesDetails = el("details", { class: "disclosure", hidden: true },
    el("summary", {}, "Adjuntar las imágenes del HTML"),
    field("Archivos de imagen", attachedImages, {
      help: "Elige imágenes con el mismo nombre que en el HTML. También puedes adjuntarlas después desde la ficha.",
    }));
  const url = input("urls", originUrl ?? "", { type: "url", placeholder: "https://", disabled: true });
  const text = area("text", "", { rows: 7, disabled: true });
  const controls = [
    ["file", file, field("Archivo", file, { help: "HTML, Markdown, PDF o texto." })],
    ["url", url, field("Dirección web", url)],
    ["text", text, field("Contenido", text)],
  ];
  function setMethod() {
    for (const [id, control, container] of controls) {
      const active = id === method.value;
      container.hidden = control.disabled = !active;
      control.required = active;
    }
    const supported = method.value === "file" && /\.html?$/i.test(file.files[0]?.name ?? "");
    attachedImages.disabled = attachedImagesDetails.hidden = !supported;
  }
  file.addEventListener("change", setMethod);
  method.addEventListener("change", setMethod);
  setMethod();

  const resultArea = el("div", { class: "dialog-inner stack" });
  const dialog = el("dialog", { "aria-labelledby": "context-import-title" },
    el("header", { class: "dialog-head" }, el("h2", { id: "context-import-title" }, title),
      el("p", { class: "small muted" }, quarter.title)));

  function action(label, callback, appearance = "") {
    return button(label, { appearance, onClick: event => {
      const control = event.currentTarget;
      void trackSubmission(async () => {
        control.disabled = true;
        resultArea.setAttribute("aria-busy", "true");
        try {
          resultArea.querySelector(".import-error")?.remove();
          await callback();
        } catch (error) {
          const notice = feedback(error.message, "error");
          notice.classList.add("import-error");
          resultArea.prepend(notice);
        } finally {
          control.disabled = false;
          resultArea.removeAttribute("aria-busy");
        }
      });
    } });
  }

  async function apply(job, assignments, version, choices = []) {
    const result = await ctx.draftRequest("import/" + encodeURIComponent(job.id) + "/apply", {
      method: "POST", data: { version, assignments, review: true, choices },
    });
    const { draft, imported } = result;
    if (!imported) {
      dialog.close();
      ctx.notify("No se aplicaron cambios. Conservaste las ediciones del borrador.");
      return;
    }
    const activeQuarter = draft.snapshot.quarters[quarter.id];
    const reading = lesson && activeQuarter.lessons.find(item => item.id === lesson.id);
    const firstPending = reading?.days.find(day => day.readingImages?.some(image => !image.asset));
    const imagesPending = firstPending || !lesson && activeQuarter.introduction?.readingImages?.some(image => !image.asset);
    Object.assign(ctx.selection, { year: quarter.year, quarterId: quarter.id, section: lesson ? "lecciones" : "introduccion",
      ...(lesson && { lessonId: lesson.id, dayId: day?.id ?? firstPending?.id ?? assignments[0]?.dayId ?? "sabado" }) });
    await ctx.refreshDraft(false, result);
    dialog.close();
    if (fromSources || analyzed) ctx.navigate("lecciones");
    else ctx.render();
    const notice = lesson ? "Guardaste " + imported + (imported === 1 ? " día" : " días") + " en el borrador." : "Introducción guardada en este navegador.";
    ctx.notify(imagesPending ? notice + " Las imágenes pendientes se adjuntan desde la ficha." : notice);
  }

  async function compare(job, assignments) {
    if (!assignments.length) throw new Error("Elige al menos un día para guardar.");
    const { version } = ctx.currentDraft();
    const { rows } = await ctx.draftRequest("import/" + encodeURIComponent(job.id) + "/review", {
      method: "POST", data: { version, assignments },
    });
    const fields = rows.flatMap(row => row.fields);
    if (!fields.some(field => field.kind !== "keep")) {
      dialog.close();
      ctx.notify("El archivo no trae cambios para incorporar. Conservaste tus ediciones.");
      return;
    }
    if (fields.every(field => field.kind === "add")) {
      await apply(job, assignments, version);
      return;
    }
    const comparison = reviewFields(rows);
    resultArea.replaceChildren(
      el("h3", { tabindex: -1 }, "Revisar cambios de importación"),
      el("p", {}, "Se conservarán tus correcciones. Marca los campos en los que quieras usar el archivo nuevo."),
      comparison.nodes,
      el("div", { class: "row row-end" }, button("Cancelar", { appearance: "secondary", onClick: () => dialog.close() }),
        action("Guardar cambios de importación", () => apply(job, assignments, version, comparison.choices()))),
    );
    resultArea.querySelector("h3")?.focus();
  }

  function reviewIncomplete(job, proposal) {
    const assignments = proposal.assignments ?? [];
    const repair = lesson && proposal.review && repairDays(job, lesson, target, assignments);
    const list = proposal.review && el("ul", { class: "list" }, proposal.review.map(day =>
      el("li", {}, el("strong", {}, day.label + " · " + day.status),
        day.expected && el("div", { class: "small muted" }, "En el archivo, " + day.printed + ". En el trimestre, " + day.expected + "."))));
    resultArea.replaceChildren(
      feedback(job.items.find(item => item.error)?.error ?? proposal.reason, "warn"),
      list, repair?.nodes,
      el("div", { class: "row row-end" },
        button("Elegir otro archivo", { appearance: "secondary", onClick: () => {
          resultArea.replaceChildren(form);
          file.focus();
        } }),
        job.status !== "failed" && button("Revisión avanzada", { appearance: "quiet", onClick: () => {
          Object.assign(ctx.selection, { ...target, jobId: job.id, importLevel: day ? "day" : lesson ? "week" : "introduction" });
          dialog.close();
          ctx.navigate("importar");
        } }),
        (assignments.length || repair) && action("Continuar con las lecturas elegidas", () => compare(job, repair ? repair.assignments() : assignments)),
      ),
    );
  }

  const cancel = button("Cancelar", { appearance: "secondary", onClick: () => dialog.close() });
  const form = bindForm(el("form", { class: "stack", "data-skip-dirty": "" },
    field("Origen del contenido", method), controls.map(item => item[2]), attachedImagesDetails,
    el("div", { class: "row row-end" }, cancel, button("Importar al borrador", { type: "submit", lead: "import" }))),
  async (data, messages) => {
    data.set("target", JSON.stringify(target));
    messages.replaceChildren(feedback("Reconociendo el contenido…"));
    cancel.disabled = true;
    try {
      const { job } = await ctx.draftRequest("import", { method: "POST", data });
      const proposal = automaticImportAssignments(job, target, ctx.currentDraft().snapshot);
      if (proposal.ready) await compare(job, proposal.assignments);
      else reviewIncomplete(job, proposal);
    } finally {
      cancel.disabled = false;
    }
  });
  resultArea.append(form);
  dialog.append(resultArea);
  dialog.addEventListener("cancel", event => {
    if (form.getAttribute("aria-busy") === "true" || resultArea.getAttribute("aria-busy") === "true") event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    originalFocus?.focus();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
  if (analyzed) {
    const proposal = automaticImportAssignments(analyzed, target, ctx.currentDraft().snapshot);
    try {
      if (proposal.ready) await compare(analyzed, proposal.assignments);
      else reviewIncomplete(analyzed, proposal);
    } catch (error) {
      resultArea.prepend(feedback(error.message, "error"));
    }
  }
}
