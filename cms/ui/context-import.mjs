import { automaticImportAssignments, newImportAssignments } from "../lib/lesson-import.mjs";
import { area, bindForm, button, confirmDialog, el, feedback, field, input, select } from "./dom.mjs";

export async function openContextImport(ctx, quarter, lesson) {
  if (!await ctx.saveEditing()) return;
  const element = lesson ? "lesson" : "introduction";
  const target = { year: quarter.year, quarterId: quarter.id, level: lesson ? "week" : "quarter", element,
    ...(lesson && { lessonId: lesson.id }) };
  const title = lesson ? "Importar lección " + lesson.number : "Importar introducción";
  const originalFocus = document.activeElement;
  const method = select("source", [["file", "Adjuntar archivo"], ["url", "Pegar una dirección web"], ["text", "Pegar texto"]], "file");
  const file = input("files", "", { type: "file", accept: ".html,.htm,.md,.markdown,.txt,.pdf", required: true });
  const url = input("urls", "", { type: "url", placeholder: "https://", disabled: true });
  const text = area("text", "", { rows: 7, disabled: true });
  const controls = [
    ["file", file, field("Archivo", file, { help: "HTML, Markdown, PDF o texto." })],
    ["url", url, field("Dirección web", url)],
    ["text", text, field("Contenido", text)],
  ];
  const setMethod = () => {
    for (const [id, control, container] of controls) {
      container.hidden = id !== method.value;
      control.disabled = id !== method.value;
      control.required = id === method.value;
    }
  };
  method.addEventListener("change", setMethod);
  setMethod();
  const partial = el("div", { class: "stack-compact", "aria-live": "polite" });
  const confirm = button("Importar al borrador", { type: "submit", lead: "import" });
  const dialog = el("dialog", { "aria-labelledby": "context-import-title" },
    el("header", { class: "dialog-head" }, el("h2", { id: "context-import-title" }, title),
      el("p", { class: "small muted" }, quarter.title)));
  const cancel = button("Cancelar", { appearance: "secondary", onClick: () => dialog.close() });

  async function apply(job, assignments) {
    const draft = ctx.currentDraft();
    assignments = newImportAssignments(job, assignments, draft.snapshot);
    if (!assignments.length) {
      dialog.close();
      ctx.notify("Ese archivo ya está incorporado. Conservaste las ediciones del borrador.");
      return;
    }
    const activeQuarter = draft.snapshot.quarters[quarter.id];
    const activeLesson = activeQuarter.lessons.find(item => item.id === lesson?.id);
    const existing = lesson
      ? activeLesson.days.filter(day => day.contentMarkdown?.trim() && assignments.some(item => item.dayId === day.id))
      : activeQuarter.description?.trim();
    if ((lesson ? existing.length > 0 : existing) && !await confirmDialog("Reemplazar contenido del borrador",
      lesson ? "La importación sustituirá el texto de " + existing.length + " día(s) en esta lección." : "La importación sustituirá el texto de la introducción.",
      "Reemplazar y guardar")) return;
    const result = await ctx.draftRequest("import/" + encodeURIComponent(job.id) + "/apply", {
      method: "POST", data: { version: draft.version, assignments },
    });
    Object.assign(ctx.selection, { year: quarter.year, quarterId: quarter.id, section: lesson ? "lecciones" : "introduccion",
      ...(lesson && { lessonId: lesson.id, dayId: assignments[0]?.dayId ?? "sabado" }) });
    await ctx.refreshDraft(false, result);
    dialog.close();
    ctx.render();
    ctx.notify(lesson ? "Guardaste " + assignments.length + " día(s) en el borrador." : "Introducción guardada en este navegador.");
  }

  const form = bindForm(el("form", { class: "dialog-inner stack", "data-skip-dirty": "" },
    field("Origen del contenido", method), controls.map(item => item[2]), partial,
    el("div", { class: "row row-end" }, cancel, confirm)),
  async (data, messages) => {
    partial.replaceChildren();
    data.set("target", JSON.stringify(target));
    messages.replaceChildren(feedback("Reconociendo el contenido…"));
    cancel.disabled = true;
    try {
      const { job } = await ctx.draftRequest("import", { method: "POST", data });
      const proposal = automaticImportAssignments(job, target, ctx.currentDraft().snapshot);
      if (proposal.ready) {
        await apply(job, proposal.assignments);
        return;
      }
      messages.replaceChildren();
      partial.append(feedback(job.items.find(item => item.error)?.error ?? proposal.reason, "warn"));
      if (proposal.review) partial.append(el("ul", { class: "list" }, proposal.review.map(day =>
        el("li", {}, el("strong", {}, day.label + " · " + day.status),
          day.expected && el("div", { class: "small muted" }, "En el archivo: " + day.printed + ". En el trimestre: " + day.expected + ".")))));
      if (proposal.assignments?.length) {
        partial.append(button("Guardar " + proposal.assignments.length + " día(s) reconocidos", {
          appearance: "secondary", onClick: async event => {
            const control = event.currentTarget;
            control.disabled = true;
            try { await apply(job, proposal.assignments); }
            catch (error) { messages.replaceChildren(feedback(error.message, "warn")); }
            finally { control.disabled = false; }
          },
        }));
      }
      if (job.status !== "failed") partial.append(button("Revisar archivo", { appearance: "quiet", onClick: () => {
        Object.assign(ctx.selection, { ...target, jobId: job.id, importLevel: lesson ? "week" : "introduction" });
        dialog.close();
        ctx.navigate("importar");
      } }));
    } finally {
      cancel.disabled = false;
    }
  });
  dialog.append(form);
  dialog.addEventListener("cancel", event => {
    if (form.getAttribute("aria-busy") === "true") event.preventDefault();
  });
  dialog.addEventListener("close", () => {
    dialog.remove();
    originalFocus?.focus();
  }, { once: true });
  document.body.append(dialog);
  dialog.showModal();
}
