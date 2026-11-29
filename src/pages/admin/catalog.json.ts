import type { APIRoute } from "astro";
import { loadSnapshot } from "../../../cms/lib/catalog.mjs";
import { publicCatalog } from "../../../cms/lib/public-catalog.mjs";

export const prerender = true;

export const GET: APIRoute = () => {
  const current = loadSnapshot(process.cwd());
  const snapshot = process.env.INCLUDE_DRAFT_QUARTERS === "1" ? current : publicCatalog(current);
  const commit = process.env.VERCEL_GIT_COMMIT_SHA ?? "";
  return Response.json({ commit, snapshot }, { headers: { "Cache-Control": "no-store" } });
};
