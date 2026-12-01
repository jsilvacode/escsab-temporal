const decoder = new TextDecoder();
const pathPart = /^[a-z0-9_.-]+$/i;

export async function repositorySourceFiles(url, { allowedHosts, download, maxBytes }) {
  const [owner, repo, route, branch, ...folder] = url.pathname.split("/").filter(Boolean);
  const parts = [owner, repo, ...(branch ? [branch, ...folder] : [])];
  if (url.hostname !== "github.com" || !parts.every(segment => pathPart.test(segment ?? "") && segment !== "." && segment !== "..")
    || route && (route !== "tree" || !branch)) {
    throw new Error("Usa el enlace a un repositorio público o a una carpeta de GitHub.");
  }
  if (!allowedHosts.includes("api.github.com") || !allowedHosts.includes("raw.githubusercontent.com")) {
    throw new Error("Autoriza GitHub como origen de los archivos de esta fuente.");
  }
  const root = "https://api.github.com/repos/" + owner + "/" + repo;
  async function get(address, limit) {
    const response = await download(address, { allowedHosts, maxBytes: limit });
    if (!(response.bytes instanceof Uint8Array) || response.bytes.length > limit) throw new Error("GitHub no devolvió un índice válido.");
    if (response.url && new URL(response.url).hostname !== "api.github.com") throw new Error("El índice salió de la API de GitHub.");
    return JSON.parse(decoder.decode(response.bytes));
  }
  const ref = branch || (await get(root, 60_000)).default_branch;
  if (typeof ref !== "string" || !ref || ref.length > 180 || /^[./]|[\s?#\\]/.test(ref)) {
    throw new Error("El repositorio no tiene una rama pública reconocible.");
  }
  const { tree, truncated } = await get(root + "/git/trees/" + encodeURIComponent(ref) + "?recursive=1", maxBytes);
  if (!Array.isArray(tree)) throw new Error("El repositorio no devolvió una lista de archivos.");
  const prefix = folder.length ? folder.join("/") + "/" : "";
  const files = tree.flatMap(file => {
    if (file?.type !== "blob" || typeof file.path !== "string" || !file.path.startsWith(prefix)
      || file.path.split("/").some(segment => !segment || segment === "." || segment === "..")) return [];
    const path = file.path.split("/").map(encodeURIComponent).join("/");
    const address = "https://raw.githubusercontent.com/" + [owner, repo, encodeURIComponent(ref), path].join("/");
    return [{ path: file.path, url: address, ...(typeof file.sha === "string" && /^[a-f0-9]{40}$/i.test(file.sha) && { revision: "git:" + file.sha.toLowerCase() }) }];
  });
  return { files, truncated: truncated === true };
}
