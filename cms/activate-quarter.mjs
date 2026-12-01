import { execFileSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { applyDueActivation, loadSnapshot, publicationIssues, snapshotFiles } from "./lib/catalog.mjs";

const snapshot = loadSnapshot(process.cwd());
const staging = process.env.GITHUB_REPOSITORY === "jsilvacode/escsab-temporal";
const next = applyDueActivation(snapshot, new Date(), { allowTestActivation: staging });
if (process.argv.includes("--check")) {
  console.log("pending=" + Boolean(next));
} else if (next) {
  const issues = publicationIssues(next, { allowPartialNonActive: staging, allowTestActivation: staging });
  if (issues.length) throw new Error(issues.join("\n"));
  const active = next.registry.activeCatalog;
  const id = next.registry.quarters.find(item => item.catalog === active).id;
  for (const manifest of ["public/manifests/" + id + ".json", "public/resource-manifest.json"]) {
    execFileSync("python3", ["scripts/audit_resources.py", "--catalog", active, "--manifest", manifest, "--write-manifest"], { stdio: "inherit" });
  }
  writeFileSync("resource-automation.json.activation", snapshotFiles(next).get("resource-automation.json"));
  renameSync("resource-automation.json.activation", "resource-automation.json");
  console.log("Trimestre vigente " + id);
}
