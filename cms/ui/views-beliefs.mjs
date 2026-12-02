import { beliefCategories, beliefEntries, beliefPresentationDefaults as defaults, describeBeliefCategory } from "../../src/data/beliefsPresentation.ts";
import { area, bindForm, button, card, el, field, input, select } from "./dom.mjs";
import { showEditorialPreview } from "./editorial-preview.mjs";

function optionalText(name, value) {
  const text = value.trim();
  return text ? { [name]: text } : {};
}

export function beliefsView(ctx) {
  const { beliefs: presentation = {} } = ctx.draft.snapshot.site;
  const disabled = !ctx.canSite;
  const portada = {
    eyebrow: input("eyebrow", presentation.eyebrow ?? "", { disabled, maxlength: 100, placeholder: defaults.eyebrow }),
    title: input("title", presentation.title ?? "", { disabled, maxlength: 120, placeholder: defaults.title }),
    description: area("description", presentation.description ?? "", { disabled, maxlength: 600, rows: 3, placeholder: defaults.description }),
  };
  const credits = {
    creditLabel: input("creditLabel", presentation.creditLabel ?? "", { disabled, maxlength: 120, placeholder: defaults.creditLabel }),
    creditUrl: input("creditUrl", presentation.creditUrl ?? "", { disabled, type: "url", placeholder: defaults.creditUrl }),
    editionLabel: input("editionLabel", presentation.editionLabel ?? "", { disabled, maxlength: 120, placeholder: defaults.editionLabel }),
    editionUrl: input("editionUrl", presentation.editionUrl ?? "", { disabled, type: "url", placeholder: defaults.editionUrl }),
  };
  const categories = beliefCategories.map(category => {
    const saved = presentation.categories?.find(item => item.id === category.id);
    const title = input("categoryTitle", saved?.title ?? "", { disabled, maxlength: 120, placeholder: category.title });
    const image = input("categoryImage", saved?.image ?? "", { disabled, placeholder: describeBeliefCategory(category.id).image });
    const alt = input("categoryAlt", saved?.alt ?? "", { disabled, maxlength: 180 });
    return {
      node: el("details", { class: "disclosure" }, el("summary", {}, saved?.title || category.title),
        el("div", { class: "form-grid" }, field("Nombre del tema", title), field("Dirección de la imagen", image),
          field("Texto alternativo", alt, { wide: true }))),
      value: () => ({ id: category.id, ...optionalText("title", title.value), ...optionalText("image", image.value), ...optionalText("alt", alt.value) }),
    };
  });

  const entries = beliefEntries.map(belief => {
    const saved = presentation.cards?.find(item => item.slug === belief.slug);
    const title = input("cardTitle", saved?.title ?? "", { disabled, maxlength: 180, placeholder: belief.title });
    const summary = area("cardSummary", saved?.summary ?? "", { disabled, maxlength: 1000, rows: 4 });
    const excerpt = belief.paragraphs[0] ?? "";
    if (excerpt) summary.placeholder = excerpt.length > 155 ? excerpt.slice(0, 154).trimEnd() + "…" : excerpt;
    return {
      slug: belief.slug,
      label: String(belief.number).padStart(2, "0") + ". " + (saved?.title || belief.title),
      node: el("div", { class: "stack-compact" }, field("Título de la ficha", title), field("Resumen editorial", summary)),
      value: () => ({ slug: belief.slug, ...optionalText("title", title.value), ...optionalText("summary", summary.value) }),
    };
  });
  const selected = entries.find(item => item.slug === ctx.selection.beliefSlug) ?? entries[0];
  const choice = select("beliefSlug", entries.map(item => [item.slug, item.label]), selected.slug);
  const entryFields = el("div", {}, selected.node);
  choice.addEventListener("input", event => event.stopPropagation());
  choice.addEventListener("change", event => {
    event.stopPropagation();
    const entry = entries.find(item => item.slug === choice.value);
    if (entry) entryFields.replaceChildren(entry.node);
  });

  const previewButtons = ctx.capabilities.browser ? [
    button("Guardar y ver la portada", { type: "submit", name: "preview-index", appearance: "secondary" }),
    button("Guardar y ver la ficha", { type: "submit", name: "preview-belief", appearance: "secondary" }),
  ] : null;
  const form = el("form", { class: "stack" },
    el("div", { class: "grid-2" },
      card("Portada", el("div", { class: "stack-compact" }, field("Etiqueta", portada.eyebrow),
        field("Título", portada.title), field("Presentación", portada.description))),
      card("Créditos y edición", el("div", { class: "stack-compact" },
        field("Nombre del recurso acreditado", credits.creditLabel), field("Enlace del crédito", credits.creditUrl),
        field("Texto del enlace de la edición", credits.editionLabel), field("Enlace de la edición digital", credits.editionUrl)))),
    card("Temas e imágenes", el("div", { class: "stack-compact" }, categories.map(category => category.node)),
      { caption: "Cada imagen se usa en la portada y las fichas del tema." }),
    card("Fichas de las creencias", el("div", { class: "stack-compact" }, field("Creencia", choice), entryFields),
      { caption: "Edita los títulos y resúmenes que acompañan las declaraciones oficiales." }),
    !disabled ? el("div", { class: "row" }, button("Guardar presentación", { type: "submit" }), previewButtons) : null);
  if (!disabled) bindForm(form, async (_data, _messages, event) => {
    const fields = Object.entries({ ...portada, ...credits }).flatMap(([name, control]) => Object.entries(optionalText(name, control.value)));
    const categoryOverrides = categories.map(item => item.value()).filter(item => Object.keys(item).length > 1);
    const cardOverrides = entries.map(item => item.value()).filter(item => Object.keys(item).length > 1);
    const beliefs = Object.fromEntries(fields);
    if (categoryOverrides.length) beliefs.categories = categoryOverrides;
    if (cardOverrides.length) beliefs.cards = cardOverrides;
    const beliefSlug = choice.value;
    await ctx.change("site.update", { beliefs }, "Presentación de Creencias guardada.", { selection: { beliefSlug } });
    const preview = event?.submitter?.name;
    if (preview !== "preview-index" && preview !== "preview-belief") return;
    const { registry } = ctx.currentDraft().snapshot;
    const quarterId = registry.quarters.find(entry => entry.catalog === registry.activeCatalog)?.id;
    if (quarterId) await showEditorialPreview(ctx, {
      quarterId, section: "creencias", beliefSlug: preview === "preview-belief" ? beliefSlug : undefined,
    });
  });

  return ctx.page("Creencias", "Edita la presentación del índice y las fichas. Las declaraciones, sus referencias y los textos de la edición permanecen vinculados al corpus oficial.",
    el("div", { class: "stack" },
      disabled ? el("p", { class: "notice" }, "Vista de consulta. La edición de esta sección requiere permiso de administración.") : null,
      form));
}
