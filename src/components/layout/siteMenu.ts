export function setupSiteMenu(root: Document | HTMLElement) {
  const toggle = root.querySelector<HTMLButtonElement>("#menu-toggle");
  const drawer = root.querySelector("#sidebar");
  const close = root.querySelector<HTMLButtonElement>("#sidebar-close");
  if (!toggle || !drawer || !close) return;

  const setOpen = (open: boolean, moveFocus = false) => {
    drawer.classList.toggle("mobile-open", open);
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
    if (moveFocus) (open ? close : toggle).focus();
  };
  const opened = () => toggle.getAttribute("aria-expanded") === "true";
  const signal = new AbortController();
  const options = { signal: signal.signal };
  toggle.addEventListener("click", () => setOpen(!opened(), true), options);
  close.addEventListener("click", () => setOpen(false, true), options);
  drawer.addEventListener("click", event => {
    if (opened() && (event.target as Element).closest("a[href]")) setOpen(false, true);
  }, options);
  root.addEventListener("keydown", event => {
    if ((event as KeyboardEvent).key === "Escape" && opened() && !document.body.classList.contains("modal-open")) {
      setOpen(false, true);
    }
  }, options);
  return () => signal.abort();
}
