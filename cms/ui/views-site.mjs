import { archiveCopy, defaultSidebarBanners, defaultSidebarHeading, libraryCopy, siteBrand } from "../../src/data/siteAppearance.mjs";
import { showEditorialPreview } from "./editorial-preview.mjs";
import { area, bindForm, button, card, checkbox, confirmDialog, el, field, input, select } from "./dom.mjs";
import { catalogQuarters, imageUploadField, quarterLabel, uploadImage } from "./views-content.mjs";
import { readerSettings } from "./views-readers.mjs";

const sections = [
  ["home", "Inicio"], ["lessons", "Lecciones"], ["resources", "Recursos"], ["beliefs", "Creencias"],
  ["archive", "Trimestres"], ["bible", "Biblia"], ["custom", "Personalizado"],
];
const widgetTypes = [
  ["weekly-presentation", "Presentación de la semana"],
  ["teacher-reading", "Material para maestros"],
  ["complementary-book", "Libro complementario"],
  ["reavivados", "Reavivados"],
  ["friday-reading", "Lectura del viernes"],
  ["resource-library", "Biblioteca de recursos"],
  ["materials", "Colección de materiales"],
  ["notice", "Aviso de texto"],
  ["link", "Enlace"],
];
const weekDays = [
  ["", "Todos los días"], ["sabado", "Sábado"], ["domingo", "Domingo"], ["lunes", "Lunes"],
  ["martes", "Martes"], ["miercoles", "Miércoles"], ["jueves", "Jueves"], ["viernes", "Viernes"],
];
const palettes = [["clasica", "Clásica"], ["azul", "Azul"], ["oliva", "Oliva"]];
const readingFonts = [["literata", "Literata"], ["lora", "Lora"], ["georgia", "Georgia"]];
const paletteColors = { clasica: "#0b1d33", azul: "#17476b", oliva: "#344438" };

export function structureView(ctx) {
  const { site } = ctx.draft.snapshot;
  return settingsPage(ctx, "Estructura", "structureTab", [
    ["menu", "Menú", () => navigation(ctx, site.navigation ?? [])],
    ["widgets", "Widgets", () => widgetSettings(ctx, site.widgets ?? [])],
    ["pie", "Pie de página", () => footerSettings(ctx, site.footer ?? {})],
  ]);
}

export function siteView(ctx) {
  const { site } = ctx.draft.snapshot;
  return settingsPage(ctx, "Apariencia", "appearanceTab", [
    ["marca", "Marca y cabecera", () => brandSettings(ctx, site)],
    ["banners", "Banners laterales", () => bannerSettings(ctx, site.appearance ?? {})],
    ["estilo", "Colores y letra", () => appearance(ctx, site.theme ?? {})],
    ["paginas", "Biblioteca y archivo", () => pageSettings(ctx, site.appearance ?? {})],
    ["identidad", "Buscadores y redes", () => identitySettings(ctx, site.seo ?? {})],
    ["lectores", "Lectores", () => readerSettings(ctx)],
  ]);
}

function settingsPage(ctx, title, key, tabs) {
  const active = tabs.find(([id]) => id === ctx.selection[key]) ?? tabs[0];
  const switchTab = async (id, focusSelector) => {
    if (id === active[0]) return;
    if (document.querySelector('form[data-cms-dirty="true"]') &&
        !await confirmDialog("Cambiar de sección", "Hay cambios sin guardar en este formulario.", "Cambiar")) return;
    if (!await ctx.saveEditing()) return;
    ctx.selection[key] = id;
    ctx.render();
    document.querySelector(focusSelector)?.focus();
  };
  const menu = el("nav", { class: "row settings-tabs", "aria-label": "Secciones de " + title },
    tabs.map(([id, label]) => button(label, { appearance: id === active[0] ? "small" : "secondary small",
      "aria-pressed": String(id === active[0]), onClick: () => switchTab(id, '.settings-tabs [aria-pressed="true"]') })));
  const picker = select("settingsSection", tabs.map(([id, label]) => [id, label]), active[0], { "aria-label": "Sección de " + title });
  picker.addEventListener("change", async () => {
    const chosen = picker.value;
    picker.value = active[0];
    await switchTab(chosen, ".settings-tabs-select select");
  });
  const switcher = el("div", { class: "settings-tabs-wrap" }, menu,
    el("div", { class: "settings-tabs-select" }, field("Sección de " + title.toLowerCase(), picker)));
  return ctx.page(title, "", el("div", { class: "stack" }, sitePermissions(ctx), switcher, active[2]()));
}

function sitePermissions(ctx) {
  return ctx.canSite ? null : el("p", { class: "notice" }, "Vista de consulta. Los cambios de diseño requieren permiso de administración.");
}

function appearanceButtons(ctx, name) {
  return ctx.canSite ? el("div", { class: "row" }, button(name, { type: "submit" }),
    ctx.capabilities.browser ? button("Guardar y ver vista previa", { type: "submit", name: "preview", appearance: "secondary" }) : null) : null;
}

async function saveAppearance(ctx, data, label, event, target = { section: "portada" }) {
  await ctx.change("site.update", data, label);
  if (event?.submitter?.name !== "preview") return;
  const { registry, quarters } = ctx.currentDraft().snapshot;
  const quarterId = target.quarterId || registry.quarters.find(entry => entry.catalog === registry.activeCatalog)?.id;
  if (!quarterId) return;
  if (target.section === "widgets") {
    const lesson = quarters[quarterId]?.lessons[0];
    if (lesson) await showEditorialPreview(ctx, { quarterId, lessonId: lesson.id, dayId: target.dayId });
  } else await showEditorialPreview(ctx, { quarterId, ...target });
}

function appearanceImage(ctx, item, key, label, { fallback } = {}) {
  const address = input(key, item[key] ?? "", { placeholder: fallback ?? "https://… o /images/…", disabled: !ctx.canSite });
  const upload = imageUploadField(ctx, key + "File", "Adjuntar " + label.toLowerCase(), item[key], item[key + "Asset"], ctx.canSite);
  return {
    content: el("div", { class: "stack-compact" }, field(label + " · Dirección", address), upload.node),
    async read() {
      const file = upload.file();
      return file?.size ? { [key + "AssetId"]: await uploadImage(ctx, file) } : { [key]: address.value };
    },
  };
}

function brandSettings(ctx, site) {
  const disabled = !ctx.canSite;
  const brand = siteBrand(site);
  const logo = appearanceImage(ctx, site.appearance?.brand ?? {}, "logo", "Logo");
  const background = appearanceImage(ctx, site.appearance?.header ?? {}, "image", "Imagen de fondo");
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Nombre en el encabezado", input("name", brand.name, { maxlength: 100, required: true, disabled })),
      field("Lema", input("tagline", brand.tagline, { maxlength: 160, disabled })),
      logo.content, background.content),
    appearanceButtons(ctx, "Guardar marca"));
  if (ctx.canSite) bindForm(form, async (data, _messages, event) => saveAppearance(ctx, { appearance: {
    brand: { name: data.get("name"), tagline: data.get("tagline"), ...await logo.read() },
    header: await background.read(),
  } }, "Marca y cabecera guardadas.", event));
  return card("Marca y encabezado", form);
}

function bannerSettings(ctx, appearance) {
  const disabled = !ctx.canSite;
  const banners = appearance.sidebarBanners ?? defaultSidebarBanners;
  const editor = listEditor(banners, banner => {
    const title = input("bannerTitle", banner.title, { required: true, maxlength: 100, disabled });
    const description = input("bannerDescription", banner.description, { maxlength: 160, disabled });
    const href = input("bannerHref", banner.href, { required: true, disabled });
    const image = appearanceImage(ctx, banner, "image", "Imagen del banner");
    const alt = input("bannerAlt", banner.alt, { maxlength: 180, disabled });
    const play = checkbox("bannerIcon", "Mostrar icono de video", Boolean(banner.play), { disabled });
    const visible = checkbox("bannerVisible", "Visible", banner.visible !== false, { disabled });
    return {
      controls: [el("div", { class: "stack-compact" }, field("Título", title), field("Descripción", description)),
        el("div", { class: "stack-compact" }, field("Enlace", href), image.content),
        el("div", { class: "stack-compact" }, field("Texto alternativo", alt), play, visible)],
      read: async () => ({ id: banner.id, title: title.value, description: description.value, href: href.value,
        ...await image.read(), alt: alt.value, play: play.querySelector("input").checked, visible: visible.querySelector("input").checked }),
    };
  }, () => ({ id: "banner-" + crypto.randomUUID().slice(0, 12) }), ctx.canSite, "Agregar banner");
  const form = el("form", { class: "stack-compact" },
    field("Encabezado de los banners", input("sidebarHeading", appearance.sidebarHeading ?? defaultSidebarHeading, { maxlength: 120, disabled })),
    editor.content, appearanceButtons(ctx, "Guardar banners"));
  if (ctx.canSite) bindForm(form, async (data, _messages, event) =>
    saveAppearance(ctx, { appearance: { sidebarHeading: data.get("sidebarHeading"), sidebarBanners: await Promise.all(editor.read()) } },
      "Banners guardados.", event));
  return card("Banners laterales", form);
}

function listEditor(initial, renderRow, blank, editable, label) {
  const rows = el("ol", { class: "layout-list" });
  const readers = new Map();
  const dirty = () => rows.dispatchEvent(new Event("change", { bubbles: true }));
  function add(value) {
    const row = el("li", { class: "layout-item" });
    const { controls, read } = renderRow(value);
    const actions = editable ? el("div", { class: "row" },
      button("↑", { appearance: "secondary small", "aria-label": "Subir elemento", onClick: () => {
        if (row.previousElementSibling) {
          row.before(row.previousElementSibling);
          dirty();
        }
        row.querySelector("button")?.focus();
      } }),
      button("↓", { appearance: "secondary small", "aria-label": "Bajar elemento", onClick: () => {
        if (row.nextElementSibling) {
          row.after(row.nextElementSibling);
          dirty();
        }
        row.querySelector("button")?.focus();
      } }),
      button("Quitar", { appearance: "quiet small", onClick: () => {
        readers.delete(row);
        row.remove();
        dirty();
        rows.parentElement?.querySelector(".list-add")?.focus();
      } })) : null;
    row.append(...controls, ...(actions ? [actions] : []));
    readers.set(row, read);
    rows.append(row);
    return row;
  }
  for (const value of initial) add(value);
  const addButton = editable ? button(label, { class: "button secondary small list-add", lead: "plus", onClick: () => {
    add(blank()).querySelector("input,select")?.focus();
    dirty();
  } }) : null;
  return {
    content: [rows, addButton],
    read: () => Array.from(rows.children, row => readers.get(row)()),
  };
}

function navigation(ctx, links) {
  const disabled = !ctx.canSite;
  const editor = listEditor(links, item => {
    const label = input("label", item.label, { required: true, disabled, maxlength: 45 });
    const href = input("href", item.href, { required: true, disabled });
    const section = select("section", sections, item.section);
    section.disabled = disabled || item.section !== "custom";
    const visible = checkbox("visible", "Visible", item.visible !== false, { disabled });
    const desktop = checkbox("desktop", "En escritorio", item.desktop !== false, { disabled });
    const mobile = checkbox("mobileMenu", "En menú móvil", item.mobileMenu !== false, { disabled });
    return {
      controls: [field("Etiqueta", label), field("Destino", href), el("div", { class: "stack-compact" }, field("Sección", section), visible, desktop, mobile)],
      read: () => ({
        ...item, label: label.value.trim(), href: href.value.trim(), section: section.value,
        visible: visible.querySelector("input").checked, desktop: desktop.querySelector("input").checked, mobileMenu: mobile.querySelector("input").checked,
      }),
    };
  }, () => ({ section: "custom", label: "", href: "", visible: true, mobile: true }), ctx.canSite, "Agregar enlace");
  const form = el("form", { class: "stack-compact" }, editor.content, appearanceButtons(ctx, "Guardar menú"));
  if (ctx.canSite) bindForm(form, (_data, _messages, event) => saveAppearance(ctx, { navigation: editor.read() }, "Menú guardado.", event));
  return card("Menú principal", form, { caption: "Cambia etiquetas, orden, destinos y visibilidad." });
}

function appearance(ctx, theme) {
  const disabled = !ctx.canSite;
  const palette = select("palette", palettes, theme.palette ?? "clasica", { disabled });
  const font = select("readingFont", readingFonts, theme.readingFont ?? "literata", { disabled });
  const accent = input("accent", theme.accent ?? "#d4af37", { disabled, type: "color" });
  const previewHead = el("div", { class: "palette-head" }, siteBrand(ctx.draft.snapshot.site).name);
  const previewText = el("p", {}, "Texto de lectura para revisar el contraste y la tipografía elegida.");
  const previewAccent = el("strong", {}, "Versículo para memorizar");
  const preview = el("div", { class: "palette-preview" }, previewHead, previewText, previewAccent);
  function syncPreview() {
    previewHead.style.backgroundColor = paletteColors[palette.value] ?? paletteColors.clasica;
    previewText.style.fontFamily = (readingFonts.find(([id]) => id === font.value)?.[1] ?? "Georgia") + ", Georgia, serif";
    previewAccent.style.borderLeft = "4px solid " + accent.value;
    previewAccent.style.paddingLeft = "9px";
  }
  for (const control of [palette, font, accent]) control.addEventListener("input", syncPreview);
  syncPreview();
  const styleForm = el("form", { class: "stack-compact" }, field("Paleta", palette),
    field("Tipografía de lectura", font), field("Color de acento", accent), preview,
    appearanceButtons(ctx, "Guardar apariencia"));
  if (ctx.canSite) bindForm(styleForm, (data, _messages, event) => saveAppearance(ctx, {
    theme: { ...theme, palette: data.get("palette"), readingFont: data.get("readingFont"), accent: data.get("accent") },
  }, "Apariencia guardada.", event));
  return card("Colores y tipografía", styleForm);
}

function identitySettings(ctx, seo) {
  const disabled = !ctx.canSite;
  const image = appearanceImage(ctx, seo, "image", "Imagen al compartir", { fallback: "/images/og-cover.svg" });
  const favicon = appearanceImage(ctx, seo, "favicon", "Icono de pestaña", { fallback: "/favicon.svg" });
  const seoForm = el("form", { class: "stack-compact" },
    field("Título del sitio", input("title", seo.title, { disabled, required: true, maxlength: 96 })),
    field("Descripción", area("description", seo.description, { disabled, maxlength: 255, rows: "3" })),
    field("Texto alternativo de la imagen social", input("imageAlt", seo.imageAlt, { disabled, maxlength: 180 })),
    el("div", { class: "form-grid" }, image.content, favicon.content),
    appearanceButtons(ctx, "Guardar datos del sitio"));
  if (ctx.canSite) bindForm(seoForm, async (data, _messages, event) => saveAppearance(ctx, {
    seo: { title: data.get("title"), description: data.get("description"), imageAlt: data.get("imageAlt"),
      ...await image.read(), ...await favicon.read() },
  }, "Datos del sitio guardados.", event, { section: "identidad" }));
  return card("Datos para buscadores y redes", seoForm);
}

function pageSettings(ctx, appearance) {
  const disabled = !ctx.canSite;
  const library = { ...libraryCopy, ...appearance.library };
  const archive = { ...archiveCopy, ...appearance.archive };
  const image = appearanceImage(ctx, library, "image", "Imagen de la biblioteca");
  const libraryForm = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Título público de la biblioteca", input("title", library.title, { disabled, required: true, maxlength: 120 })),
      field("Etiqueta sobre el título", input("eyebrow", library.eyebrow, { disabled, maxlength: 120 })),
      field("Bajada de la portada", input("subtitle", library.subtitle, { disabled, maxlength: 320 })),
      field("Título de la lista de materiales", input("materialsTitle", library.materialsTitle, { disabled, required: true, maxlength: 120 })),
      field("Mensaje cuando no hay materiales", input("emptyLabel", library.emptyLabel, { disabled, required: true, maxlength: 180 })),
      field("Texto alternativo de la portada", input("imageAlt", library.imageAlt, { disabled, maxlength: 180 }))),
    image.content, appearanceButtons(ctx, "Guardar portada de la biblioteca"));
  if (ctx.canSite) bindForm(libraryForm, async (data, _messages, event) => {
    const fields = Object.fromEntries(data);
    delete fields.imageFile;
    return saveAppearance(ctx, { appearance: { library: { ...fields, ...await image.read() } } },
      "Portada de la biblioteca guardada.", event, { section: "biblioteca" });
  });
  const archiveForm = el("form", { class: "stack-compact" },
    field("Título del archivo", input("title", archive.title, { disabled, required: true, maxlength: 120 })),
    field("Descripción del archivo", area("description", archive.description, { disabled, maxlength: 300, rows: "2" })),
    appearanceButtons(ctx, "Guardar archivo"));
  if (ctx.canSite) bindForm(archiveForm, (data, _messages, event) => saveAppearance(ctx,
    { appearance: { archive: Object.fromEntries(data) } }, "Archivo guardado.", event, { section: "archivo" }));
  return [card("Portada de la biblioteca", libraryForm), card("Archivo de trimestres", archiveForm)];
}

function widgetSettings(ctx, widgets) {
  const disabled = !ctx.canSite;
  const quarters = [["", "Todos los trimestres"], ...catalogQuarters(ctx).map(({ quarter }) => [quarter.id, quarterLabel(quarter)])];
  const editor = listEditor(widgets, widget => {
    const kind = select("type", widgetTypes, widget.type, { disabled });
    const title = input("title", widget.title, { disabled, required: true });
    const scope = select("quarterId", quarters, widget.quarterId ?? "", { disabled });
    const day = select("dayId", weekDays, widget.dayId ?? "", { disabled });
    const enabled = checkbox("enabled", "Visible", widget.enabled !== false, { disabled });
    const text = area("text", widget.text, { disabled, rows: "2" });
    const href = input("href", widget.href, { disabled, placeholder: "https://… o /recursos" });
    const textField = field("Texto del aviso", text);
    const hrefField = field("Destino", href);
    const sync = () => {
      textField.hidden = kind.value !== "notice";
      hrefField.hidden = kind.value !== "link";
      text.required = !textField.hidden && !disabled;
      href.required = !hrefField.hidden && !disabled;
    };
    kind.addEventListener("change", sync);
    sync();
    return {
      controls: [
        el("div", { class: "stack-compact" }, field("Tipo", kind), field("Título", title)),
        el("div", { class: "stack-compact" }, field("Trimestre", scope), textField, hrefField),
        el("div", { class: "stack-compact" }, field("Día", day), enabled),
      ],
      read: () => ({
        ...widget, type: kind.value, title: title.value.trim(),
        enabled: enabled.querySelector("input").checked, placement: "sidebar",
        quarterId: scope.value || undefined, dayId: day.value || undefined,
        text: kind.value === "notice" ? text.value.trim() : undefined,
        href: kind.value === "link" ? href.value.trim() : undefined,
      }),
    };
  }, () => ({ id: "widget-" + crypto.randomUUID().slice(0, 12), type: "notice", title: "", enabled: true }), ctx.canSite, "Agregar widget");
  const form = el("form", { class: "stack-compact" }, editor.content, appearanceButtons(ctx, "Guardar widgets"));
  if (ctx.canSite) bindForm(form, (_data, _messages, event) => {
    const ordered = editor.read();
    const changed = ordered.find((item, index) => {
      const previous = widgets[index];
      return !previous || ["id", "type", "title", "enabled", "quarterId", "dayId", "text", "href"]
        .some(key => item[key] !== previous[key]);
    });
    return saveAppearance(ctx, { widgets: ordered }, "Widgets guardados.", event,
      { section: "widgets", quarterId: changed?.quarterId, dayId: changed?.dayId ?? (changed?.type === "friday-reading" ? "viernes" : undefined) });
  });
  return card("Widgets de la barra lateral", form, { caption: "Ordena los bloques y define dónde aparecen." });
}

function footerSettings(ctx, footer) {
  const disabled = !ctx.canSite;
  const editor = listEditor(footer.links ?? [], link => {
    const label = input("label", link.label, { required: true, disabled });
    const href = input("href", link.href, { required: true, disabled });
    const description = input("description", link.description, { disabled });
    const iconUrl = input("iconUrl", link.iconUrl, { disabled });
    return {
      controls: [
        field("Etiqueta", label), el("div", { class: "stack-compact" }, field("Destino", href), field("Icono", iconUrl)),
        field("Descripción", description),
      ],
      read: () => ({
        ...link, label: label.value.trim(), href: href.value.trim(), description: description.value.trim(),
        iconUrl: iconUrl.value.trim() || undefined,
      }),
    };
  }, () => ({ label: "", href: "", description: "" }), ctx.canSite, "Agregar enlace al pie");
  const form = el("form", { class: "stack-compact" },
    el("div", { class: "form-grid" },
      field("Nombre", input("brand", footer.brand, { disabled, required: true })),
      field("Créditos", input("credits", footer.credits, { disabled, maxlength: 180 })),
      field("Título de los enlaces", input("featuredTitle", footer.featuredTitle ?? "Enlaces destacados",
        { disabled, required: true, maxlength: 120 }))),
    editor.content, appearanceButtons(ctx, "Guardar pie de página"));
  if (ctx.canSite) bindForm(form, (data, _messages, event) => saveAppearance(ctx, {
    footer: { brand: data.get("brand"), credits: data.get("credits"), featuredTitle: data.get("featuredTitle"), links: editor.read() },
  }, "Pie de página guardado.", event, { section: "pie" }));
  return card("Pie de página", form);
}
