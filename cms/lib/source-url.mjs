const publicDomain = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*$/i;
const privateDomain = /\.(?:local|localhost|internal|lan|home|test|invalid)$/i;

export function validateImportUrl(value, allowedHosts = []) {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Ingresa una URL HTTPS válida.");
  let url;
  try { url = new URL(value); }
  catch { throw new Error("Ingresa una URL HTTPS válida."); }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new Error("Usa HTTPS sin credenciales ni puertos personalizados.");
  }
  const host = url.hostname;
  if (!publicDomain.test(host) || privateDomain.test(host)) {
    throw new Error("Las fuentes requieren un dominio público autorizado.");
  }
  if (!Array.from(allowedHosts).some(value => String(value).trim().toLowerCase() === host)) {
    throw new Error(`Fuente no autorizada: ${host}.`);
  }
  url.hash = "";
  return url;
}
