function appendNode(parent, child) {
  if (child === null || child === undefined || child === false) return;
  if (Array.isArray(child)) {
    for (const item of child) appendNode(parent, item);
    return;
  }
  parent.append(child instanceof Node ? child : document.createTextNode(String(child)));
}

export function el(tag, attributes, ...children) {
  const node = document.createElement(tag);
  let value;
  for (const [key, item] of Object.entries(attributes ?? {})) {
    if (item === undefined || item === null) continue;
    if (key === "value") {
      value = item;
    } else if (typeof item === "function" && key.startsWith("on")) {
      node.addEventListener(key.slice(2).toLowerCase(), item);
    } else if (typeof item === "boolean" && !key.startsWith("aria-")) {
      if (item) node.setAttribute(key, "");
    } else {
      node.setAttribute(key, String(item));
    }
  }
  for (const child of children) appendNode(node, child);
  if (value !== undefined) node.value = String(value);
  return node;
}

const iconSpecs = {
  tray: [["path", { d: "M4 13h4l2 3h4l2-3h4" }], ["path", { d: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11A1.5 1.5 0 0 1 5.5 5z" }]],
  home: [["path", { d: "M4 13h4l2 3h4l2-3h4" }], ["path", { d: "M5.5 5h13A1.5 1.5 0 0 1 20 6.5v11a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5v-11A1.5 1.5 0 0 1 5.5 5z" }]],
  book: [["path", { d: "M2 5.5A2.5 2.5 0 0 1 4.5 3H10a2 2 0 0 1 2 2v15.5a1.5 1.5 0 0 0-1.5-1.5H3.5A1.5 1.5 0 0 1 2 17.5z" }], ["path", { d: "M22 5.5A2.5 2.5 0 0 0 19.5 3H14a2 2 0 0 0-2 2v15.5a1.5 1.5 0 0 1 1.5-1.5h7a1.5 1.5 0 0 0 1.5-1.5z" }]],
  calendar: [["rect", { x: 3, y: 4.5, width: 18, height: 16.5, rx: 2.5 }], ["path", { d: "M8 3v3M16 3v3M3 9.5h18M8 14h2M14 14h2M8 17.5h2" }]],
  layers: [["path", { d: "m12 3 9 4.5-9 4.5-9-4.5L12 3z" }], ["path", { d: "m3 12 9 4.5 9-4.5" }], ["path", { d: "m3 16.5 9 4.5 9-4.5" }]],
  folder: [["path", { d: "m12 3 9 4.5-9 4.5-9-4.5L12 3z" }], ["path", { d: "m3 12 9 4.5 9-4.5" }], ["path", { d: "m3 16.5 9 4.5 9-4.5" }]],
  cloudCheck: [["path", { d: "M6.5 18.5H5a4 4 0 0 1-.6-7.95A6 6 0 0 1 16.2 8a4.5 4.5 0 0 1 1.3 8.8" }], ["path", { d: "m9.5 15.5 2.2 2.2 4.3-4.4" }]],
  check: [["path", { d: "M6.5 18.5H5a4 4 0 0 1-.6-7.95A6 6 0 0 1 16.2 8a4.5 4.5 0 0 1 1.3 8.8" }], ["path", { d: "m9.5 15.5 2.2 2.2 4.3-4.4" }]],
  layout: [["rect", { x: 3, y: 3.5, width: 18, height: 17, rx: 2.5 }], ["path", { d: "M3 9h18M9.5 9v11.5" }]],
  palette: [["path", { d: "M12 3a9 9 0 0 0 0 18h1.3a2.2 2.2 0 0 0 1.6-3.7 1.8 1.8 0 0 1 1.3-3h1.3A4.5 4.5 0 0 0 21 9.8C21 5.9 16.9 3 12 3z" }], ["circle", { cx: 7.5, cy: 10.5, r: 1 }], ["circle", { cx: 10.5, cy: 7.5, r: 1 }], ["circle", { cx: 14.5, cy: 7.5, r: 1 }]],
  site: [["path", { d: "M12 3a9 9 0 0 0 0 18h1.3a2.2 2.2 0 0 0 1.6-3.7 1.8 1.8 0 0 1 1.3-3h1.3A4.5 4.5 0 0 0 21 9.8C21 5.9 16.9 3 12 3z" }], ["circle", { cx: 7.5, cy: 10.5, r: 1 }], ["circle", { cx: 10.5, cy: 7.5, r: 1 }], ["circle", { cx: 14.5, cy: 7.5, r: 1 }]],
  scroll: [["path", { d: "M6.5 4h11A1.5 1.5 0 0 1 19 5.5V19a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5.5A1.5 1.5 0 0 1 6.5 4z" }], ["path", { d: "M9 8.5h6M9 12h6M9 15.5h4" }]],
  sources: [["path", { d: "M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4" }], ["path", { d: "M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4" }]],
  import: [["path", { d: "M14 3H6.5A2 2 0 0 0 4.5 5v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V8.5z" }], ["path", { d: "M14 3v5.5h5.5M12 11.5v6m-2.5-2.5L12 17.5l2.5-2.5" }]],
  sliders: [["path", { d: "M4 6h9m4 0h3M15 4v4M4 12h3m4 0h9M9 10v4M4 18h11m4 0h1M17 16v4" }]],
  users: [["path", { d: "M16 20v-2.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 17.5V20" }], ["circle", { cx: 10, cy: 7.5, r: 3.5 }], ["path", { d: "M20 20v-2.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.2a3.5 3.5 0 0 1 0 6.6" }]],
  plus: [["path", { d: "M12 5v14M5 12h14" }]],
  arrow: [["path", { d: "M5 12h14m-5-5 5 5-5 5" }]],
  logout: [["path", { d: "M10 4H5.5A1.5 1.5 0 0 0 4 5.5v13A1.5 1.5 0 0 0 5.5 20H10M15 8l4 4-4 4M19 12H9" }]],
  menu: [["path", { d: "M4 6.5h16M4 12h16M4 17.5h16" }]],
  close: [["path", { d: "M6 6l12 12M18 6L6 18" }]],
  eye: [["path", { d: "M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z" }], ["circle", { cx: 12, cy: 12, r: 2.8 }]],
  eyeOff: [["path", { d: "M3 3l18 18M10.6 10.6a2.8 2.8 0 0 0 3.9 3.9" }], ["path", { d: "M9.4 5.4A10.2 10.2 0 0 1 12 5c6 0 9.5 7 9.5 7a16.8 16.8 0 0 1-3.2 4.2M6.1 6.2C3.9 7.8 2.5 12 2.5 12a16.8 16.8 0 0 0 9.5 6c1.5 0 2.9-.4 4.1-1" }]],
  lock: [["rect", { x: 4.5, y: 10.5, width: 15, height: 10, rx: 2 }], ["path", { d: "M8 10.5V7.5a4 4 0 0 1 8 0v3" }]],
  checkCircle: [["circle", { cx: 12, cy: 12, r: 9 }], ["path", { d: "m8.5 12.2 2.3 2.3 4.8-4.8" }]],
  external: [["path", { d: "M14 4h6v6M20 4l-8.5 8.5" }], ["path", { d: "M18 13.5V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19V7.5A1.5 1.5 0 0 1 5 6h5.5" }]],
};

export function icon(name, size = 18) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const properties = {
    viewBox: "0 0 24 24", width: size, height: size, fill: "none",
    stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round",
    "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false",
  };
  for (const [key, value] of Object.entries(properties)) svg.setAttribute(key, value);
  for (const [tag, attrs] of iconSpecs[name] ?? iconSpecs.arrow) {
    const shape = document.createElementNS(ns, tag);
    for (const [key, value] of Object.entries(attrs)) shape.setAttribute(key, String(value));
    svg.append(shape);
  }
  return svg;
}

export function button(label, options = {}) {
  const { appearance = "", type = "button", lead, onClick, ...attributes } = options;
  return el("button", { class: "button " + appearance, type, onclick: onClick, ...attributes },
    lead ? icon(lead, 16) : null, label);
}

export function actionLink(label, href, appearance = "secondary", attrs = {}) {
  const { lead, trail, ...rest } = attrs;
  return el("a", { class: "button " + appearance, href, ...rest },
    lead ? icon(lead, 16) : null, label, trail ? icon(trail, 15) : null);
}

let fieldId = 0;

export function field(label, control, options = {}) {
  const { help, wide } = options;
  const id = "cms-field-" + ++fieldId;
  if (!control.hasAttribute("aria-label") && !control.hasAttribute("aria-labelledby")) control.setAttribute("aria-labelledby", id);
  if (help && !control.hasAttribute("aria-describedby")) control.setAttribute("aria-describedby", id + "-help");
  return el("label", { class: "field" + (wide ? " wide" : "") },
    el("span", { id }, label), control, help ? el("small", { id: id + "-help" }, help) : null);
}

export function passwordField(label, control, options = {}) {
  const { help, wide } = options;
  const id = "cms-field-" + ++fieldId;
  const inputId = id + "-input";
  control.id = inputId;
  if (help && !control.hasAttribute("aria-describedby")) control.setAttribute("aria-describedby", id + "-help");
  const toggle = el("button", {
    type: "button", class: "password-toggle",
    "aria-label": "Mostrar contraseña", "aria-pressed": "false",
  }, icon("eye", 18));
  toggle.addEventListener("click", () => {
    const reveal = control.type === "password";
    control.type = reveal ? "text" : "password";
    toggle.setAttribute("aria-pressed", String(reveal));
    toggle.setAttribute("aria-label", reveal ? "Ocultar contraseña" : "Mostrar contraseña");
    toggle.replaceChildren(icon(reveal ? "eyeOff" : "eye", 18));
    control.focus();
  });
  return el("div", { class: "field" + (wide ? " wide" : "") },
    el("label", { id, for: inputId }, label),
    el("div", { class: "password-wrap" }, control, toggle),
    help ? el("small", { id: id + "-help" }, help) : null);
}

export function input(name, value = "", attributes = {}) {
  return el("input", { name, value, ...attributes });
}

export function select(name, options, value = "", attributes = {}) {
  const rows = options.map(item => Array.isArray(item) ? item : [item, item]);
  return el("select", { name, value, ...attributes },
    rows.map(([key, label]) => el("option", { value: key }, label)));
}

export function area(name, value = "", attributes = {}) {
  return el("textarea", { name, value, ...attributes });
}

export function checkbox(name, label, checked = false, attributes = {}) {
  return el("label", { class: "check" }, el("input", { name, type: "checkbox", checked, ...attributes }), label);
}

export function values(form) {
  return Object.fromEntries(new FormData(form));
}

export function feedback(message, tone = "info", details = []) {
  const list = Array.isArray(details) && details.length
    ? el("ul", {}, details.map(detail => el("li", {}, typeof detail === "string" ? detail : (detail?.message ?? String(detail)))))
    : null;
  return el("div", { class: "notice " + tone, role: tone === "error" ? "alert" : "status" }, message, list);
}

export function setFeedback(target, error) {
  target.replaceChildren(feedback(error.message || "No se pudo completar la acción.", "error", error.details));
}

const pendingSubmissions = new Set();

export function trackSubmission(operation) {
  const pending = Promise.resolve().then(operation);
  pendingSubmissions.add(pending);
  const settle = () => pendingSubmissions.delete(pending);
  pending.then(settle, settle);
  return pending;
}

export function waitForSubmissions() {
  return Promise.all(pendingSubmissions);
}

export function bindForm(form, handler, { autosave = false } = {}) {
  const messages = el("div", { class: "form-notice", "aria-live": "polite" });
  form.append(messages);
  let changes = 0;
  let timer;
  let current;
  const run = (event, background = false) => {
    clearTimeout(timer);
    if (current) return current;
    if (!form.checkValidity()) {
      if (autosave) form.dispatchEvent(new Event("cms:save-error", { bubbles: true }));
      if (!background) form.reportValidity();
      return Promise.resolve(false);
    }
    const saving = changes;
    const active = [...form.querySelectorAll("button[type=submit]")].filter(node => !node.disabled);
    form.setAttribute("aria-busy", "true");
    if (autosave) form.dispatchEvent(new Event("cms:saving", { bubbles: true }));
    messages.replaceChildren();
    const data = new FormData(form);
    for (const node of active) node.disabled = true;
    current = trackSubmission(async () => {
      try {
        await handler(data, messages, event, { background: background || autosave });
        if (saving === changes) delete form.dataset.cmsDirty;
        return true;
      } catch (error) {
        if (form.isConnected) {
          setFeedback(messages, error);
          if (autosave) form.dispatchEvent(new Event("cms:save-error", { bubbles: true }));
        }
        return false;
      } finally {
        for (const node of active) node.disabled = false;
        form.removeAttribute("aria-busy");
        current = undefined;
        if (autosave && saving !== changes) schedule();
      }
    });
    return current;
  };
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (form.isConnected && form.dataset.cmsDirty === "true") void run(undefined, true);
    }, 1100);
  }
  const touch = () => {
    if (!form.hasAttribute("data-skip-dirty")) form.dataset.cmsDirty = "true";
    ++changes;
    if (autosave) {
      form.dispatchEvent(new Event("cms:changes", { bubbles: true }));
      schedule();
    }
  };
  form.addEventListener("input", touch);
  form.addEventListener("change", touch);
  form.addEventListener("submit", event => {
    event.preventDefault();
    void run(event);
  });
  if (autosave) form.saveEditorial = async () => {
    if (current && !await current) return false;
    if (form.dataset.cmsDirty !== "true") return true;
    return run();
  };
  return form;
}

// Flush the form the editor is leaving. A validation error keeps the same
// field and draft open, including data entered after an in-flight save.
export async function saveEditorialForms() {
  for (const form of document.querySelectorAll('form[data-cms-dirty="true"], form[aria-busy="true"]')) {
    if (!form.saveEditorial) continue;
    if (!await form.saveEditorial() || form.dataset.cmsDirty === "true") return false;
  }
  return true;
}

export function card(title, children, options = {}) {
  const { caption, action, className = "" } = options;
  return el("section", { class: "card " + className },
    title ? el("div", { class: "card-head" },
      el("div", {}, el("h2", {}, title), caption ? el("p", { class: "small" }, caption) : null),
      action) : null, children);
}

export function table(headers, rows, { label } = {}) {
  return el("div", { class: "table-wrap", role: "region", "aria-label": label, tabindex: 0 },
    el("table", { "aria-label": label },
      el("thead", {}, el("tr", {}, headers.map(item => el("th", { scope: "col" }, item)))),
      el("tbody", {}, rows.map(row =>
        el("tr", {}, row.map((cell, index) =>
          el(index === 0 ? "th" : "td", index === 0 ? { scope: "row" } : {}, cell)))))));
}

const statusLabels = {
  editing: ["En edición", "blue"], submitted: ["En revisión", "gold"],
  approved: ["Aprobado", "green"], draft: ["Borrador", "blue"],
  published: ["Publicado", "green"], archived: ["Archivado", ""],
  queued: ["En cola", ""], running: ["Procesando", "blue"],
  building: ["Construyendo", "blue"], ready: ["Listo", "green"],
  partial: ["Parcial", "gold"], failed: ["Error", "red"],
  pending: ["Pendiente", "gold"], accepted: ["Revisado", "green"], active: ["Activo", "green"],
  inactive: ["Inactivo", ""],
};
export function status(value, label) {
  const [defaultLabel, tone] = statusLabels[value] ?? [String(value ?? "—"), ""];
  return el("span", { class: "status " + tone }, label ?? defaultLabel);
}

export const roleLabel = role => ({ admin: "Administrador", editor: "Editor", reviewer: "Revisor", viewer: "Consulta" })[role] ?? String(role ?? "");
export function formattedDate(value) {
  if (!value) return "—";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short" }).format(parsed);
}

export function empty(message) {
  return el("div", { class: "empty" }, message);
}

export function confirmDialog(title, message, label = "Confirmar") {
  return new Promise(resolve => {
    const dialog = el("dialog", { "aria-labelledby": "confirm-action" },
      el("header", { class: "dialog-head" }, el("h2", { id: "confirm-action" }, title)),
      el("div", { class: "dialog-inner stack" },
        el("p", {}, message),
        el("div", { class: "row row-end" },
          button("Cancelar", { appearance: "secondary", autofocus: true, onClick: () => dialog.close("cancel") }),
          button(label, { onClick: () => dialog.close("yes") }))));
    dialog.addEventListener("close", () => {
      const confirmed = dialog.returnValue === "yes";
      dialog.remove();
      resolve(confirmed);
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}

function formatInline(line) {
  const parts = [];
  const tokens = /\x60([^\x60\n]+)\x60|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\n]+)\)/g;
  let offset = 0;
  for (const match of line.matchAll(tokens)) {
    if (match.index > offset) parts.push(line.slice(offset, match.index));
    if (match[1]) parts.push(el("code", {}, match[1]));
    else if (match[2]) parts.push(el("strong", {}, match[2]));
    else if (match[3]) parts.push(el("em", {}, match[3]));
    else parts.push(match[4]);
    offset = match.index + match[0].length;
  }
  parts.push(line.slice(offset));
  return parts;
}

export function readingPreview(text) {
  if (!text?.trim()) return [el("p", { class: "muted" }, "Agrega texto para ver la lectura.")];
  const blocks = [];
  let paragraph = [];
  let activeList = null;
  const flush = () => {
    if (!paragraph.length) return;
    blocks.push(el("p", {}, formatInline(paragraph.join("\n"))));
    paragraph = [];
  };
  for (const line of text.split(/\r?\n/)) {
    const heading = /^#{1,6}\s+(.+)/.exec(line);
    const quoted = /^>\s?(.*)/.exec(line);
    const listed = /^\s*([-*]|\d+\.)\s+(.+)/.exec(line);
    if (!line.trim() || heading || quoted || listed) flush();
    if (!listed) activeList = null;
    if (heading) blocks.push(el("h4", {}, formatInline(heading[1])));
    else if (quoted) blocks.push(el("blockquote", {}, formatInline(quoted[1])));
    else if (listed) {
      const tag = /\d/.test(listed[1]) ? "ol" : "ul";
      if (!activeList || activeList.tagName.toLowerCase() !== tag) {
        activeList = el(tag, {});
        blocks.push(activeList);
      }
      activeList.append(el("li", {}, formatInline(listed[2])));
    } else if (line.trim()) paragraph.push(line);
  }
  flush();
  return blocks;
}

export function referencesList(references) {
  const labels = [...new Set((references ?? []).map(reference => {
    return typeof reference === "string" ? reference : reference?.display;
  }).filter(Boolean))];
  return labels.length
    ? el("div", { class: "references", "aria-label": "Referencias bíblicas" }, labels.map(label => el("span", {}, label)))
    : el("p", { class: "muted small" }, "Sin sugerencias en este texto.");
}

export function setSectionFocus(root) {
  const heading = root.querySelector("h1");
  if (!heading) return;
  heading.setAttribute("tabindex", "-1");
  heading.focus({ preventScroll: true });
}
