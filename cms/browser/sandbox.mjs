import { resourceAssetUrls } from "../lib/catalog-model.mjs";
import { publishableSnapshot } from "../lib/publication-model.mjs";
import { publicSource } from "./import.mjs";

export function sandboxClient() {
  async function request(path, data) {
    const headers = { "X-CMS-Sandbox": "1" };
    if (data && !(data instanceof FormData)) headers["Content-Type"] = "application/json";
    const response = await fetch("/admin/sandbox/" + path, {
      method: data ? "POST" : "GET",
      headers, cache: "no-store",
      body: data instanceof FormData || !data ? data : JSON.stringify(data),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw Object.assign(new Error(error.error ?? "La copia local no pudo completar la operación."), { details: error.details });
    }
    return response;
  }

  async function publish(draft, readAsset, { partial = false } = {}) {
    const form = new FormData();
    form.set("base", draft.commit);
    form.set("snapshot", JSON.stringify(draft.snapshot));
    const previous = new Map(resourceAssetUrls(draft.base).map(item => [item.url, item.sha256]));
    if (partial) form.set("partial", "1");
    const changed = resourceAssetUrls(partial ? draft.snapshot : publishableSnapshot(draft.snapshot, draft.base))
      .filter(item => previous.get(item.url) !== item.sha256);
    for (const checksum of new Set(changed.map(item => item.sha256))) {
      form.append("asset", new Blob([await readAsset(checksum)]), checksum);
    }
    return (await request("publish", form)).json();
  }

  async function download(source, { maxBytes, allowMissing, allowedHosts } = {}) {
    const address = publicSource(source);
    const response = await request("source", { source: address.href, maxBytes, allowMissing, allowedHosts });
    if (response.headers.get("Content-Type")?.includes("application/json")) return response.json();
    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      url: publicSource(decodeURIComponent(response.headers.get("X-CMS-Source-URL"))),
      contentType: decodeURIComponent(response.headers.get("X-CMS-Source-Type") ?? ""),
    };
  }

  return {
    publish, download,
    async undo(id) { return (await request("undo", { id })).json(); },
    async status(id) { return (await request("status?id=" + encodeURIComponent(id))).json(); },
    async history() { return (await request("history")).json(); },
  };
}
