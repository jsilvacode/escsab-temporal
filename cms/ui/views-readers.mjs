import { bindForm, button, card, el, field, input } from "./dom.mjs";
import { showEditorialPreview } from "./editorial-preview.mjs";

export function readerSettings(ctx) {
  const current = ctx.draft.snapshot.site.readers ?? {};
  const controls = { maxlength: 240, disabled: !ctx.canSite };
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Crédito de la Biblia", input("bibleCredit", current.bibleCredit ?? "", controls)),
      field("Crédito del comentario", input("commentaryCredit", current.commentaryCredit ?? "", controls)),
      field("Crédito de los artículos", input("articleCredit", current.articleCredit ?? "", controls))),
    ctx.canSite ? el("div", { class: "row" }, button("Guardar créditos", { type: "submit" }),
      ctx.capabilities.browser ? button("Guardar y ver lectura", { type: "submit", name: "preview", appearance: "secondary" }) : null) : null);
  if (ctx.canSite) bindForm(form, async (data, _messages, event) => {
    await ctx.change("site.update", { readers: Object.fromEntries(data) }, "Créditos guardados.");
    if (event?.submitter?.name !== "preview") return;
    const { registry, quarters } = ctx.currentDraft().snapshot;
    const quarter = quarters[registry.quarters.find(item => item.catalog === registry.activeCatalog)?.id];
    const lesson = quarter?.lessons[0];
    if (lesson) await showEditorialPreview(ctx, { quarterId: quarter.id, lessonId: lesson.id });
  });
  return card("Créditos de lectores", form);
}
