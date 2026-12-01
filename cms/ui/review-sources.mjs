import { actionLink, bindForm, button, card, confirmDialog, el, empty, feedback, field,
  formattedDate, input, select, setFeedback, status, table } from "./dom.mjs";

const modeOptions = [["manual", "Solo cuando yo lo pida"], ["automatic", "Buscar periódicamente"]];
const scopeOptions = [["quarter", "Trimestre completo"], ["week", "Una lección"], ["day", "Un día"]];

function scopeLabel(quarter, source) {
  const { lessonId, dayId } = source.scope ?? {};
  const lesson = quarter.lessons.find(item => item.id === lessonId);
  const day = lesson?.days.find(item => item.id === dayId);
  return lesson ? "Lección " + lesson.number + (day ? " · " + day.dayName : "") : "Trimestre completo";
}

function sourceForm(ctx, quarter, type, source) {
  const disabled = !ctx.canEdit;
  const mode = select("mode", modeOptions, source?.mode ?? "manual", { disabled });
  const scope = select("scope", scopeOptions, source?.scope?.dayId ? "day" : source?.scope?.lessonId ? "week" : "quarter", { disabled });
  const lesson = select("lesson", quarter.lessons.map(item => [item.id, "Lección " + item.number + " · " + item.title]),
    source?.scope?.lessonId ?? quarter.lessons[0]?.id ?? "", { disabled });
  const day = select("day", [], "");
  const lessonField = field("Lección que se revisa", lesson);
  const dayField = field("Día que se revisa", day);
  function sync(preferred = day.value) {
    const current = quarter.lessons.find(item => item.id === lesson.value);
    day.replaceChildren(...(current?.days ?? []).map(item => el("option", { value: item.id }, item.dayName)));
    if (current?.days.some(item => item.id === preferred)) day.value = preferred;
    lessonField.hidden = scope.value === "quarter";
    dayField.hidden = scope.value !== "day";
    lesson.disabled = disabled || lessonField.hidden;
    day.disabled = disabled || dayField.hidden;
  }
  scope.addEventListener("change", () => sync());
  lesson.addEventListener("change", () => sync());
  sync(source?.scope?.dayId);
  const pause = ctx.canEdit && source && button(source.enabled ? "Pausar" : "Reanudar", {
    appearance: "secondary", onClick: async event => {
      const control = event.currentTarget;
      if (control.closest("form")?.dataset.cmsDirty === "true") {
        ctx.notify("Guarda los cambios de la fuente antes de " + (source.enabled ? "pausarla." : "reanudarla."));
        return;
      }
      control.disabled = true;
      try {
        await ctx.change("resource.review-source", { quarterId: quarter.id, ...source, enabled: !source.enabled },
          source.enabled ? "Fuente pausada en el borrador." : "Fuente reanudada en el borrador.");
      } catch (error) { ctx.notify(error.message, "error"); }
      finally { control.disabled = false; }
    },
  });
  const remove = ctx.canEdit && source && button("Retirar fuente", { appearance: "quiet", onClick: async event => {
    if (!await confirmDialog("Retirar fuente", "Se retirará «" + source.name + "» de este trimestre al publicar.", "Retirar")) return;
    const control = event.currentTarget;
    control.disabled = true;
    try {
      await ctx.change("resource.review-source", { quarterId: quarter.id, id: source.id, remove: true },
        "Fuente retirada del borrador.", { selection: { reviewSourceId: "" } });
    } catch (error) { ctx.notify(error.message, "error"); }
    finally { control.disabled = false; }
  } });
  return bindForm(el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Nombre de la fuente", input("name", source?.name, { maxlength: 120, required: true, disabled })),
      field("Página, archivo o repositorio", input("url", source?.url, { type: "url", placeholder: "https://…", required: true, disabled })),
      field("Revisión", mode), field("Alcance", scope), lessonField, dayField),
    el("details", { class: "disclosure" }, el("summary", {}, "Dominios adicionales"),
      field("Dominios de los archivos", input("hosts", source?.extraHosts?.join(", "), { disabled }),
        { help: "Solo si el índice enlaza archivos en otro dominio. Sepáralos con comas." })),
    ctx.canEdit ? el("div", { class: "row" }, button("Guardar fuente", { type: "submit" }), pause, remove) : null),
  data => {
    const id = source?.id ?? "fuente-" + crypto.randomUUID().slice(0, 12);
    return ctx.change("resource.review-source", {
      quarterId: quarter.id, id, type, name: data.get("name"), url: data.get("url"), mode: mode.value,
      enabled: source?.enabled ?? true, extraHosts: String(data.get("hosts") ?? "").split(",").map(host => host.trim()).filter(Boolean),
      scope: {
        ...(scope.value !== "quarter" && { lessonId: lesson.value }),
        ...(scope.value === "day" && { dayId: day.value }),
      },
    }, mode.value === "automatic" ? "Fuente guardada. La revisión periódica se activa al publicar." : "Fuente guardada. Ya puedes comprobarla.",
    { selection: { reviewSourceId: id } });
  });
}

function candidateScope(candidate, quarter) {
  if (candidate.target === "introduction") return "Introducción";
  if (candidate.lessonId) return scopeLabel(quarter, { scope: candidate });
  return "Elegir al incorporar";
}

function candidateTable(quarter, candidates, { open, mark, editable }) {
  if (!candidates.length) return empty("Aún no se encontraron documentos para revisar.");
  const rows = candidates.map(candidate => [
    el("div", { class: "item-text" }, el("strong", {}, candidate.title),
      actionLink("Abrir original", candidate.url, "quiet small", { target: "_blank", rel: "noopener noreferrer" })),
    candidateScope(candidate, quarter),
    candidate.reviewed ? status("accepted", "Revisado") : status("pending", "Por revisar"),
    el("div", { class: "row" },
      editable ? button("Abrir en el editor", { appearance: "secondary small", onClick: () => open(candidate) }) : null,
      editable && !candidate.reviewed ? button("Marcar revisado", {
        appearance: "quiet small", onClick: event => mark(candidate, event.currentTarget),
      }) : null),
  ]);
  return table(["Documento", "Destino sugerido", "Estado", ""], rows, { label: "Documentos encontrados" });
}

export function reviewSourcesPanel(ctx, quarter, type, open) {
  const rules = (quarter.resourceAutomation?.reviewSources ?? []).filter(source => source.type === type);
  const preferred = ctx.selection.reviewSourceId;
  const current = preferred === "" ? undefined : rules.find(source => source.id === preferred) ?? rules[0];
  const picker = select("reviewSourceId", [["", "Nueva fuente"], ...rules.map(source =>
    [source.id, source.name + (source.enabled ? "" : " (pausada)")])], current?.id ?? "");
  picker.addEventListener("change", async () => {
    if (document.querySelector("form[data-cms-dirty='true']") &&
        !await confirmDialog("Cambiar fuente", "Hay datos sin guardar en este formulario.", "Cambiar")) {
      picker.value = current?.id ?? "";
      return;
    }
    ctx.selection.reviewSourceId = picker.value;
    ctx.render();
  });

  const form = sourceForm(ctx, quarter, type, current);
  const content = el("div", { class: "stack-compact", "aria-live": "polite" });
  if (!current) return card("Fuentes para revisar", el("div", { class: "stack-compact" },
    rules.length ? field("Fuente", picker) : null, form), { caption: "Detecta documentos para incorporar desde el panel." });

  const path = "review-source/" + quarter.id + "/" + current.id;
  async function load(options) {
    const outcome = await ctx.draftRequest(path, options);
    if (!content.isConnected) return;
    const { candidates, warnings, manualAt, automaticAt, history } = outcome;
    async function mark(candidate, control) {
      control.disabled = true;
      try { await load({ method: "POST", data: { mark: true, url: candidate.url, checksum: candidate.checksum } }); }
      catch (error) { ctx.notify(error.message, "error"); }
      finally { control.disabled = false; }
    }
    content.replaceChildren(
      automaticAt ? el("p", { class: "small muted" }, "Último hallazgo programado · " + formattedDate(automaticAt)) : null,
      manualAt ? el("p", { class: "small muted" }, "Última comprobación manual · " + formattedDate(manualAt)) : null,
      warnings.length ? feedback("Observaciones de la fuente", "info", warnings) : null,
      candidateTable(quarter, candidates, { open: candidate => open(candidate, current), mark, editable: ctx.canEdit }),
      history.length ? el("details", { class: "disclosure" }, el("summary", {}, "Comprobaciones recientes"),
        el("ul", { class: "list" }, history.map(item => el("li", {}, formattedDate(item.at) + " · " +
          (item.candidates ? item.candidates + " documento(s)" : "Sin documentos disponibles"))))) : null,
    );
  }
  queueMicrotask(() => load().catch(error => { if (content.isConnected) setFeedback(content, error); }));
  const scan = current.enabled && ctx.canEdit ? button("Comprobar ahora", { appearance: "secondary", onClick: async event => {
    const control = event.currentTarget;
    if (form.dataset.cmsDirty === "true") {
      ctx.notify("Guarda los cambios de la fuente antes de comprobarla.");
      return;
    }
    control.disabled = true;
    content.prepend(feedback("Buscando documentos…"));
    try { await load({ method: "POST", data: {} }); }
    catch (error) { setFeedback(content, error); }
    finally { control.disabled = false; }
  } }) : null;
  const published = ctx.capabilities.sandbox
    ? "La copia local comprueba semanalmente las reglas publicadas."
    : "GitHub comprueba las fuentes tres veces por semana.";
  const cadence = current.mode === "automatic" && current.enabled ? el("p", { class: "small muted" }, published) : null;
  return card("Fuentes para revisar", el("div", { class: "stack-compact" },
    field("Fuente", picker), form,
    el("div", { class: "row" }, status(current.enabled ? "active" : "inactive", current.enabled ? "Activa" : "Pausada"),
      el("span", { class: "muted" }, scopeLabel(quarter, current)), scan),
    cadence, content));
}
