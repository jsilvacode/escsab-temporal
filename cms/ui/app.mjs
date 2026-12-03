import { actionLink, bindForm, button, card, confirmDialog, el, empty, feedback, field, formattedDate, icon, input, passwordField, roleLabel, saveEditorialForms, select, setSectionFocus, status, trackSubmission, waitForSubmissions } from "./dom.mjs";
import { calendarView, lessonView, resourcesView } from "./views-content.mjs";
import { siteView, structureView } from "./views-site.mjs";
import { beliefsView } from "./views-beliefs.mjs";
import { importView, publicationView, settingsView, sourcesView, usersView } from "./views-workflow.mjs";

const app = document.querySelector("#app");
let state = {
  user: null, csrf: "", dashboard: null, draft: null, issues: [],
  history: [], release: null, selection: {}, flash: null,
};
let draftLoad = 0;
let transport;
let firstLogin = false;
let publicationTimer;
let renderedRoute;
let switchingRoute = false;
let sending = false;
const sandboxPage = document.documentElement.hasAttribute("data-cms-sandbox");
const stagingPage = document.documentElement.hasAttribute("data-cms-staging");
const testSite = sandboxPage || stagingPage;

const cmsVersion = "CMS v2.2";
const envLabel = () => sandboxPage ? "Copia local de pruebas" : stagingPage ? "Entorno de pruebas" : transport ? "Borrador local" : "Entorno local";

const pages = {
  inicio: { title: "Mi trabajo", group: "Editorial", icon: "tray", view: dashboardView },
  calendario: { title: "Años y trimestres", group: "Editorial", icon: "calendar", view: calendarView, needsDraft: true },
  lecciones: { title: "Mi trimestre", group: "Editorial", icon: "book", view: lessonView, needsDraft: true },
  importar: { title: "Importar", group: "Configuración", icon: "import", view: importView, needsDraft: true },
  recursos: { title: "Biblioteca y recursos", group: "Editorial", icon: "layers", view: resourcesView, needsDraft: true },
  estructura: { title: "Estructura", group: "Configuración", icon: "layout", view: structureView, needsDraft: true },
  sitio: { title: "Apariencia", group: "Configuración", icon: "palette", view: siteView, needsDraft: true },
  creencias: { title: "Creencias", group: "Configuración", icon: "scroll", view: beliefsView, needsDraft: true },
  fuentes: { title: "Fuentes", group: "Configuración", icon: "sources", view: sourcesView },
  publicacion: { title: "Publicaciones", group: "Editorial", icon: "cloudCheck", view: publicationView, needsDraft: true },
  ajustes: { title: "Ajustes técnicos", group: "Configuración", icon: "sliders", view: settingsView, needsDraft: true, capability: "browser" },
  equipo: { title: "Usuarios y permisos", group: "Configuración", icon: "users", view: usersView, capability: "manage" },
};

function brand() {
  return el("div", { class: "brand" },
    el("span", { class: "brand-mark" }, icon("book", 19)),
    el("span", { class: "brand-copy" }, el("strong", {}, "Escuela Sabática CL"), el("span", {}, "Administrador del sitio")));
}

async function request(path, { method = "GET", data } = {}) {
  if (transport) return transport(path, { method, data });
  const headers = new Headers({ Accept: "application/json" });
  const init = { method, headers, credentials: "same-origin", cache: "no-store" };
  if (method !== "GET" && state.csrf) headers.set("X-CSRF-Token", state.csrf);
  if (data instanceof FormData) init.body = data;
  else if (data !== undefined) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(data);
  }
  const result = await fetch("/admin/api/" + path, init);
  const body = await result.json().catch(() => ({}));
  if (!result.ok) {
    if (result.status === 401 && state.user && path !== "login") {
      clearSession();
      renderLogin("La sesión terminó. Vuelve a ingresar.");
    }
    const error = new Error(body.error || "No se pudo completar la solicitud.");
    error.status = result.status;
    error.details = body.details;
    throw error;
  }
  return body;
}

function clearSession() {
  clearTimeout(publicationTimer);
  renderedRoute = undefined;
  ++draftLoad;
  state = {
    user: null, csrf: "", dashboard: null, draft: null, issues: [],
    history: [], release: null, selection: {}, flash: null,
  };
}

function currentRoute() {
  const name = window.location.hash.slice(1);
  const item = Object.hasOwn(pages, name) ? pages[name] : null;
  if (!item || (item.capability && !state.dashboard?.capabilities?.[item.capability])) return "inicio";
  return name;
}

function navigate(name, options = {}) {
  if (options.message) state.flash = { message: options.message, tone: options.tone ?? "success" };
  if (currentRoute() === name) return render({ focus: true });
  window.location.hash = name;
}

function renderLogin(message) {
  document.title = "Iniciar sesión | Escuela Sabática CL";
  const userField = transport
    ? el("div", { class: "field" },
        el("span", { class: "field-label" }, "Usuario"),
        el("div", { class: "auth-account-chip" },
          el("span", { class: "avatar", "aria-hidden": "true" }, "RM"),
          el("strong", {}, "rmedina")),
        input("username", "rmedina", { type: "hidden" }))
    : field("Usuario", input("username", "", {
        autocomplete: "username", required: true, autofocus: true,
      }));
  const pwInput = input("password", "", {
    type: "password", autocomplete: firstLogin ? "new-password" : "current-password",
    required: true, autofocus: Boolean(transport),
  });
  const form = bindForm(el("form", { class: "stack" },
    userField,
    passwordField(firstLogin ? "Nueva contraseña local" : "Contraseña", pwInput),
    button("Entrar al panel", { type: "submit", appearance: "full", lead: "arrow" })),
  async formData => {
    const session = await request("login", { method: "POST", data: Object.fromEntries(formData) });
    if (!session.user) throw new Error("No se recibió una sesión válida.");
    state.user = session.user;
    state.csrf = session.csrf ?? "";
    firstLogin = false;
    await initializeDashboard();
  });
  const versionMeta = cmsVersion + " · " + envLabel();
  app.replaceChildren(el("div", { class: "auth-page" },
    el("aside", { class: "auth-side" },
      el("div", { class: "auth-emblem" }, el("span", { class: "brand-mark brand-mark-lg" }, icon("book", 23))),
      el("div", { class: "auth-copy" },
        el("h2", {}, "Escuela Sabática CL"),
        el("p", { class: "auth-subtitle" }, "Administrador del sitio")),
      el("p", { class: "auth-foot" }, versionMeta)),
    el("main", { class: "auth-main" },
      el("div", { class: "auth-mobile-brand" }, brand()),
      el("section", { class: "auth-card" },
        el("h1", {}, "Iniciar sesión"),
        firstLogin ? el("p", { class: "muted small auth-hint" }, "Define la contraseña para este navegador.") : null,
        message ? feedback(message, "warn") : null,
        form),
      el("p", { class: "auth-mobile-foot" }, versionMeta))));
}

function renderError(error) {
  app.replaceChildren(el("main", { class: "main error-view" }, card("No se pudo abrir el panel",
    el("div", { class: "stack" }, feedback(error.message, "error", error.details),
      button("Reintentar", { onClick: boot, appearance: "secondary" })))));
}

async function boot() {
  try {
    const { user, csrf, setup } = await request("session");
    firstLogin = Boolean(setup);
    state.user = user;
    state.csrf = csrf ?? "";
    if (!state.user) return renderLogin();
    await initializeDashboard();
  } catch (error) {
    if (error.status !== 401) renderError(error);
  }
}

async function refreshDashboard() {
  const dashboard = await request("dashboard");
  state.dashboard = dashboard;
}

async function initializeDashboard() {
  await refreshDashboard();
  const items = state.dashboard.drafts ?? [];
  const preferred = items.find(draft => draft.status === "editing" && draft.ownerId === state.user.id)
    ?? items.find(draft => draft.status === "submitted" && state.dashboard.capabilities.review)
    ?? items.find(draft => draft.status === "editing") ?? items[0];
  if (preferred) await selectDraft(preferred.id, false);
  render({ focus: true });
}

function savedSelection() {
  try {
    return JSON.parse(sessionStorage.getItem("escuela-cms-seleccion") ?? "{}") ?? {};
  } catch {
    return {};
  }
}

function rememberSelection(selection) {
  const { year, quarterId, lessonId, dayId, section } = selection;
  try { sessionStorage.setItem("escuela-cms-seleccion", JSON.stringify({ year, quarterId, lessonId, dayId, section })); }
  catch { /* Private editing still works when session preferences are unavailable. */ }
}

function assignDraft(data) {
  if (!data.draft?.snapshot) return;
  if (data.draft.id !== state.draft?.id) state.selection = transport ? savedSelection() : {};
  state.draft = data.draft;
  state.issues = data.issues ?? data.draft.issues ?? [];
  state.history = data.history ?? data.draft.history ?? [];
  state.pieces = data.pieces ?? [];
  state.commit = data.commit;
  state.canUndoEdit = data.canUndoEdit;
  state.importVersions = data.importVersions ?? [];
  state.release = data.release ?? data.draft.release ?? null;
}

async function selectDraft(id, redraw = true) {
  const attempt = ++draftLoad;
  if (id) {
    const data = await request("drafts/" + encodeURIComponent(id));
    if (attempt !== draftLoad || !state.user) return;
    assignDraft(data);
  } else {
    state.draft = null;
    state.issues = [];
    state.history = [];
    state.release = null;
    state.selection = {};
  }
  if (redraw) render({ focus: true });
}

function makeContext() {
  const draft = state.draft;
  const capabilities = state.dashboard?.capabilities ?? {};
  const ownDraft = draft?.ownerId === state.user.id;
  const currentId = draft?.id;
  const draftPath = "drafts/" + encodeURIComponent(currentId ?? "");
  const draftRequest = (path = "", options) => request(draftPath + (path ? "/" + path : ""), options);
  const stillSelected = () => currentId === state.draft?.id;
  const loadDraft = async () => {
    const data = await draftRequest();
    if (stillSelected()) assignDraft(data);
    return data;
  };
  function change(action, data, message, options = {}) {
    return trackSubmission(async () => {
      const version = state.draft?.version;
      if (!stillSelected()) throw new Error("Selecciona de nuevo el borrador.");
      const result = await draftRequest("change", { method: "POST", data: { version, action, data } });
      if (stillSelected()) {
        assignDraft(result);
        if (options.background && transport) {
          updateSavedState();
          return result;
        }
        if (!transport || !result.draft?.snapshot) {
          await loadDraft();
          await refreshDashboard();
        }
        if (!stillSelected()) return result;
        if (message) state.flash = { message, tone: "success" };
        if (options.selection) {
          const selection = typeof options.selection === "function" ? options.selection(state.draft.snapshot) : options.selection;
          Object.assign(state.selection, selection);
        }
        render({ focus: Boolean(options.focus) });
      }
      return result;
    });
  }
  async function lifecycle(action, data = {}) {
    if (!stillSelected()) throw new Error("Selecciona de nuevo el borrador.");
    const result = await draftRequest(action, {
      method: "POST", data: { version: state.draft.version, ...data },
    });
    if (stillSelected()) {
      assignDraft(result);
      await loadDraft();
      await refreshDashboard();
      if (stillSelected()) render();
    }
    return result;
  }
  return {
    user: state.user, draft, capabilities, issues: state.issues, history: state.history,
    release: state.release, live: state.dashboard?.live ?? {}, drafts: state.dashboard?.drafts ?? [],
    connected: state.dashboard?.connected, connection: state.dashboard?.connection, commit: state.commit,
    pieces: state.pieces ?? [], revisions: state.dashboard?.revisions ?? [], publish: startPublication,
    currentDraft: () => state.draft, saveEditing: saveEditorialForms, canUndoEdit: state.canUndoEdit,
    importVersions: state.importVersions ?? [],
    editing: draft?.status === "editing", canEdit: capabilities.edit && draft?.status === "editing" && (capabilities.manage || ownDraft),
    canSite: capabilities.manageSite && draft?.status === "editing", selection: state.selection,
    request, draftRequest, navigate, change, lifecycle, render,
    async refreshDraft(redraw = true, response) {
      const fresh = response ?? await loadDraft();
      if (response && stillSelected()) assignDraft(response);
      if (redraw && stillSelected()) render();
      return fresh;
    },
    async openDraft(id) {
      await refreshDashboard();
      await selectDraft(id);
    },
    async refresh() {
      await refreshDashboard();
      if (state.draft) await loadDraft();
      render();
        },
    newDraft: openCreateDraft,
    notify(message, tone = "success") {
      const target = document.querySelector(".flash");
      if (target) target.replaceChildren(feedback(message, tone));
    },
    page(title, description, content, action) {
      return [
        el("div", { class: "page-head" },
          el("div", {}, el("h1", {}, title), description ? el("p", {}, description) : null), action),
        content,
      ];
    },
  };
}

function updateSavedState() {
  for (const label of document.querySelectorAll("[data-draft-saved]")) {
    label.textContent = "✓ Guardado en este navegador · " + new Intl.DateTimeFormat("es-CL", { hour: "2-digit", minute: "2-digit" })
      .format(new Date(state.draft.updatedAt));
  }
  for (const badge of document.querySelectorAll("[data-piece-id]")) {
    badge.textContent = state.pieces?.some(item => item.id === badge.dataset.pieceId) ? "Cambios privados" : badge.dataset.pieceState;
  }
}

function publicationInProgress() {
  return ["submitting", "validating", "deploying"].includes(state.release?.state)
    || state.draft?.status === "building";
}

function openCreateDraft() {
  const title = "Crear borrador";
  const dialog = el("dialog", { "aria-labelledby": "new-draft-title" },
    el("header", { class: "dialog-head" }, el("h2", { id: "new-draft-title" }, title)));
  const form = bindForm(el("form", { class: "dialog-inner stack" },
    field("Nombre", input("title", "", { required: true, maxlength: 100, autofocus: true, placeholder: "Ej. Trimestre 2027 Q1" }),
      { help: "Usa el catálogo actual como punto de partida." }),
    el("div", { class: "row row-end" }, button("Cancelar", { appearance: "secondary", onClick: () => dialog.close() }),
      button(title, { type: "submit" }))),
  async data => {
    const { draft } = await request("drafts", { method: "POST", data: { title: data.get("title") } });
    dialog.close();
    await refreshDashboard();
    await selectDraft(draft.id, false);
    state.flash = { message: "Borrador creado.", tone: "success" };
    navigate("calendario");
  });
  dialog.append(form);
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
}

function safeAction(fn) {
  return async () => {
    try {
      await fn();
    } catch (error) {
      const flash = document.querySelector(".flash");
      flash?.replaceChildren(feedback(error.message, "error", error.details));
    }
  };
}

async function startPublication(pieces) {
  if (sending || publicationInProgress()) return;
  sending = true;
  const id = state.draft?.id;
  try {
    await waitForSubmissions();
    if (!state.user || state.draft?.id !== id) return;
    if (!state.dashboard?.connected || !state.draft || state.draft.status !== "editing") return;
    if (testSite && !pieces?.length) throw new Error("Marca al menos una pieza para publicar.");
    document.querySelector(".flash")?.replaceChildren(feedback("Preparando la selección…"));
    const data = await request("drafts/" + id + "/publish", {
      method: "POST", data: { version: state.draft.version, ...(testSite && { pieces }) },
    });
    if (!state.user || state.draft?.id !== id) return;
    assignDraft(data);
    render();
  } finally {
    sending = false;
  }
}

function schedulePublicationCheck() {
  clearTimeout(publicationTimer);
  if (!transport || !publicationInProgress()) return;
  const current = state.release;
  const id = state.draft.id;
  publicationTimer = setTimeout(async () => {
    try {
      const data = await request("drafts/" + id + "/check", { method: "POST" });
      if (!state.user || state.draft?.id !== id) return;
      assignDraft(data);
      if (JSON.stringify(current) !== JSON.stringify(state.release)) {
        await refreshDashboard();
        if (state.release?.state === "published") {
          state.flash = { message: "La copia de prueba ya refleja los cambios guardados.", tone: "success" };
        }
        if (state.release?.state === "failed") {
          state.flash = { message: "No se pudo actualizar el sitio de prueba. El borrador sigue guardado; puedes reintentar desde Publicación.", tone: "warn" };
        }
        if (state.user && currentRoute() === "publicacion" &&
            !document.querySelector("form[data-cms-dirty='true'], form[aria-busy='true']")) render();
        else {
          document.querySelector(".flash")?.replaceChildren(state.flash ? feedback(state.flash.message, state.flash.tone) : null);
          state.flash = null;
          schedulePublicationCheck();
        }
        return;
      }
    } catch (error) {
      if (state.user) document.querySelector(".flash")?.replaceChildren(feedback(error.message, "warn"));
    }
    schedulePublicationCheck();
  }, sandboxPage ? 1200 : current?.state === "submitting" ? 300 : 10_000);
}

function buildShell(route, ctx, mainContent) {
  const drawer = el("aside", { id: "section-drawer", class: "sidebar" });
  const backdrop = el("div", { class: "drawer-backdrop", hidden: true });
  const pendingCount = (ctx.pieces ?? []).length;

  let toggle;
  const setOpen = open => {
    drawer.classList.toggle("is-open", open);
    backdrop.hidden = !open;
    toggle?.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("drawer-open", open);
  };

  toggle = button("Menú", {
    appearance: "secondary small nav-toggle", lead: "menu",
    "aria-expanded": "false", "aria-controls": "section-drawer",
    onClick: () => setOpen(!drawer.classList.contains("is-open")),
  });
  const closeDrawer = el("button", {
    type: "button", class: "button quiet small drawer-close",
    "aria-label": "Cerrar menú", onclick: () => { setOpen(false); toggle.focus(); },
  }, icon("close", 18));
  backdrop.addEventListener("click", () => setOpen(false));
  drawer.addEventListener("keydown", event => {
    if (event.key === "Escape" && drawer.classList.contains("is-open")) {
      setOpen(false);
      toggle.focus();
    }
  });

  const nav = el("nav", { id: "section-nav", "aria-label": "Secciones del CMS" });
  const groups = [
    ["Editorial", ["inicio", "lecciones", "calendario", "recursos", "publicacion"]],
    ["Configuración", ["estructura", "sitio", "creencias", "fuentes", "importar", "ajustes", "equipo"]],
  ];
  for (const [label, names] of groups) {
    const links = names.filter(name => !pages[name].capability || ctx.capabilities[pages[name].capability]);
    nav.append(el("div", { class: "nav-group" }, el("div", { class: "nav-label" }, label),
      links.map(name => el("a", {
        href: "#" + name, class: "nav-link", "aria-current": name === route ? "page" : null,
        onclick: () => setOpen(false),
      },
        el("span", { class: "nav-link-main" }, icon(pages[name].icon, 18), el("span", { class: "nav-link-text" }, pages[name].title)),
        name === "publicacion" && pendingCount > 0 ? el("span", { class: "nav-badge", "aria-label": pendingCount + " pendientes" }, pendingCount) : null))));
  }
  drawer.append(
    el("div", { class: "sidebar-drawer-head" }, brand(), closeDrawer),
    nav,
    el("div", { class: "sidebar-footer" },
      el("span", { class: "sidebar-state" }, envLabel()),
      el("small", {}, "v2.2")),
  );

  const initials = ctx.user.username.slice(0, 2).toUpperCase();
  const logout = button("Salir", { appearance: "quiet small topbar-logout", lead: "logout", onClick: safeAction(async () => {
    if (!await saveEditorialForms()) return;
    await request("logout", { method: "POST", data: {} });
    clearSession();
    renderLogin();
  }) });
  const selected = pages[route];
  const inFlight = publicationInProgress();
  const publishLabel = inFlight ? "Ver actualización" : "Revisar publicación";
  const publishButton = transport && ctx.draft ? button(publishLabel, {
    appearance: "small topbar-publish" + (inFlight ? " is-busy" : ""),
    lead: inFlight ? undefined : "cloudCheck", "data-cms-publish": "", disabled: sending,
    onClick: () => navigate("publicacion"),
  }) : null;
  if (publishButton && inFlight) {
    publishButton.prepend(el("span", { class: "spinner spinner-light", "aria-hidden": "true" }));
  }
  if (publishButton && pendingCount > 0 && !inFlight) {
    publishButton.append(el("span", { class: "button-badge" }, pendingCount));
  }

  const header = el("header", { class: "topbar" },
    el("div", { class: "topbar-brand" }, toggle, brand()),
    el("div", { class: "topbar-bar" },
      el("div", { class: "topbar-context" },
        el("span", { class: "crumb" }, el("span", { class: "crumb-group" }, (selected.group ?? "Panel") + " / "), el("strong", {}, selected.title)),
        testSite ? el("span", { class: "env-pill" }, sandboxPage ? "Copia local de pruebas" : "Entorno de pruebas") : null),
      el("div", { class: "topbar-tools" },
        actionLink("Ver sitio", "/", "secondary small topbar-site-link", { target: "_blank", rel: "noopener", trail: "external" }),
        publishButton,
        el("div", { class: "topbar-user" }, el("span", { class: "avatar", "aria-hidden": "true" }, initials),
          el("span", { class: "topbar-user-copy" }, el("strong", {}, ctx.user.username), el("small", {}, roleLabel(ctx.user.role)))),
        logout)));

  return el("div", { class: "shell" }, header,
    el("div", { class: "shell-body" }, backdrop, drawer,
      el("div", { class: "content" }, mainContent)));
}

function draftSelector(ctx) {
  if (transport) return null;
  const draftChoice = select("working-draft", [["", "Elegir borrador"], ...ctx.drafts.map(item => [item.id, item.title])],
    ctx.draft?.id ?? "");
  draftChoice.addEventListener("change", async () => {
    draftChoice.disabled = true;
    try {
      await selectDraft(draftChoice.value);
    } catch (error) {
      document.querySelector(".flash")?.replaceChildren(feedback(error.message, "error", error.details));
    } finally {
      draftChoice.disabled = false;
      draftChoice.value = state.draft?.id ?? "";
    }
  });
  return el("div", { class: "scope" },
    el("div", {}, el("label", {}, "Borrador activo ", draftChoice),
      ctx.draft ? status(ctx.draft.status) : null),
    el("div", { class: "scope-status" },
      ctx.draft ? button("Actualizar", { appearance: "quiet small", "aria-label": "Actualizar borrador", onClick: safeAction(() => ctx.refreshDraft()) }) : null,
      ctx.capabilities.edit ? button("Crear borrador", { appearance: "secondary small", lead: "plus", onClick: ctx.newDraft }) : null));
}

function dashboardView(ctx) {
  const quarter = (ctx.live.quarters ?? []).find(item => item.id === ctx.live.activeQuarterId);
  if (transport) {
    return ctx.page("Mi trabajo", "Abre tu trimestre para continuar con la portada, la introducción o las lecciones.",
      el("div", { class: "stack" },
        card("Trimestre publicado", el("strong", {}, quarter?.title || "Sin trimestre activo")),
        ctx.canUndoEdit ? card("Borrador de este navegador", el("div", { class: "row" },
          el("p", {}, "Puedes recuperar lo que había antes del último guardado."),
          button("Recuperar revisión anterior", { appearance: "secondary", onClick: safeAction(async () => {
            if (await confirmDialog("Recuperar revisión anterior", "Se recuperará el borrador anterior al último guardado en este navegador.", "Recuperar")) {
              await ctx.lifecycle("undo-local");
              ctx.notify("Revisión anterior recuperada.");
            }
          }) }))) : null,
        el("div", { class: "grid-3" },
          quick("lecciones", "Edita las lecturas y citas bíblicas"),
          quick("recursos", "Agrega materiales a la biblioteca o a una lección"),
          quick("importar", "Abre un PDF, un documento o un enlace"),
          quick("calendario", "Consulta o prepara otro trimestre"),
          quick("fuentes", "Configura el origen de cada material"),
          quick("sitio", "Edita la marca, la biblioteca y la presentación del sitio"))),
      actionLink(testSite ? "Ver sitio de prueba" : "Ver sitio", "/", "secondary", { target: "_blank", rel: "noopener", trail: "external" }));
  }
  const drafts = ctx.drafts;
  const numberWaiting = drafts.filter(item => item.status === "submitted").length;
  const start = el("div", { class: "stack" },
    el("div", { class: "grid-2" },
      card(null, [
        el("span", { class: "eyebrow" }, "Trimestre publicado"),
        el("strong", {}, quarter?.title || ctx.live.activeQuarterId || "Sin trimestre activo"),
        el("p", { class: "muted" }, quarter ? String(quarter.year) + " · Trimestre " + quarter.quarterNumber : ""),
        actionLink("Gestionar trimestres", "#calendario"),
      ], { className: "active-card" }),
      card("Actividad editorial", el("div", { class: "metric-row" },
        el("div", { class: "metric" }, el("strong", {}, (ctx.live.quarters ?? []).length), el("span", {}, "Trimestres")),
        el("div", { class: "metric" }, el("strong", {}, drafts.length), el("span", {}, "Borradores")),
        el("div", { class: "metric" }, el("strong", {}, numberWaiting), el("span", {}, "En revisión"))))),
    el("div", { class: "grid-3" },
      quick("calendario", "Organiza el próximo período"),
      quick("lecciones", "Edita lecturas y referencias"),
      quick("importar", "Trabaja desde PDF, HTML, Markdown o URL")),
    card("Borradores", drafts.length ? el("ul", { class: "list" }, drafts.map(item =>
      el("li", { class: "row row-between" },
        el("div", { class: "item-text" }, el("strong", {}, item.title),
          el("span", { class: "small muted" }, formattedDate(item.updatedAt))),
        el("div", { class: "row" }, status(item.status),
          button(ctx.draft?.id === item.id ? "Revisar estado" : "Abrir", {
            appearance: "secondary small",
            onClick: safeAction(async () => {
              await selectDraft(item.id, false);
              navigate("publicacion");
            }),
          }))))) : empty("Aún no hay borradores.")));
  return ctx.page("Panel editorial", "Gestiona el contenido y revisa los cambios pendientes.", start,
    ctx.capabilities.edit ? button("Crear borrador", { lead: "plus", onClick: ctx.newDraft }) : null);
}

function quick(name, description) {
  return el("a", { class: "card card-link", href: "#" + name }, icon(pages[name].icon, 21),
    el("h3", {}, pages[name].title), el("p", { class: "muted small" }, description));
}

function render({ focus = false } = {}) {
  if (!state.user) return renderLogin();
  const ctx = makeContext();
  const route = currentRoute();
  const selected = pages[route];
  renderedRoute = route;
  if (transport) rememberSelection(state.selection);
  document.title = selected.title + " | Escuela Sabática CL";
  const flash = el("div", { class: "flash", "aria-live": "polite" },
    state.flash ? feedback(state.flash.message, state.flash.tone) : null);
  state.flash = null;
  const skipLink = el("a", { class: "skip-link", href: "#main-content", onclick: event => {
    event.preventDefault();
    document.getElementById("main-content")?.focus();
  } }, "Saltar al contenido");
  const page = selected.needsDraft && !ctx.draft
    ? ctx.page(selected.title, "", card("Elige un borrador",
      empty(ctx.capabilities.edit ? "Selecciona un borrador o crea uno para empezar." : "Solicita acceso a un borrador al equipo editorial.")))
    : selected.view(ctx);
  document.body.classList.remove("drawer-open");
  const mainContent = el("main", { id: "main-content", class: "main", tabindex: "-1" },
    draftSelector(ctx), flash, page);
  app.replaceChildren(skipLink, buildShell(route, ctx, mainContent));
  if (focus) {
    window.scrollTo(0, 0);
    setSectionFocus(app);
  }
  schedulePublicationCheck();
}

window.addEventListener("hashchange", async () => {
  if (!state.user || !state.dashboard || switchingRoute) return;
  switchingRoute = true;
  try {
    const saved = await saveEditorialForms();
    const remaining = document.querySelector("form[data-cms-dirty='true']");
    if (!saved || remaining && !await confirmDialog("Cambiar sección",
      "El formulario tiene datos pendientes de guardar.", "Continuar sin guardar")) {
      history.replaceState(null, "", "#" + renderedRoute);
      return;
    }
    render({ focus: true });
  } finally {
    switchingRoute = false;
  }
});

window.addEventListener("cms:changes", () => {
  for (const label of document.querySelectorAll("[data-draft-saved]")) label.textContent = "Cambios por guardar";
});
window.addEventListener("cms:saving", () => {
  for (const label of document.querySelectorAll("[data-draft-saved]")) label.textContent = "Guardando en este navegador…";
});
window.addEventListener("cms:save-error", () => {
  for (const label of document.querySelectorAll("[data-draft-saved]")) label.textContent = "Guardado pendiente. Revisa el formulario.";
});

window.addEventListener("beforeunload", event => {
  if (!transport || !document.querySelector("form[data-cms-dirty='true']")) return;
  event.preventDefault();
  // Keeps the native prompt on browsers that still consult returnValue.
  Reflect.set(event, "returnValue", true);
});

export async function startBrowserPortal(createTransport) {
  try {
    transport = await createTransport();
    await boot();
  } catch (error) {
    app.replaceChildren(el("main", { class: "main error-view" }, card("No se pudo abrir el panel",
      el("div", { class: "stack" }, feedback(error.message, "error"),
        button("Reintentar", { onClick: () => startBrowserPortal(createTransport), appearance: "secondary" })))));
  }
}

if (!document.documentElement.hasAttribute("data-cms-browser")) boot();
