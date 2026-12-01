import type { LibraryCollection } from "@app-types/lesson";
import type { Resource } from "@app-types/resource";
import { libraryGroups } from "@lib/resourcePlacements";
import { ResourceCard } from "./ResourceCard";

export function LibraryMaterials({ resources, collections }: { resources: Resource[]; collections?: LibraryCollection[] }) {
  const groups = libraryGroups(resources, collections);
  const count = groups.reduce((total, group) => total + group.resources.length, 0);
  return (
    <>
      <div className="section-heading">
        <h2>Biblioteca del trimestre</h2>
        <span className="muted">{count} {count === 1 ? "recurso disponible" : "recursos disponibles"}</span>
      </div>
      <div className="resource-groups" id="resources-list">
        {!groups.length && <p role="status">Material complementario: Próximamente.</p>}
        {groups.map(group => (
          <details key={group.id} className="resource-group" open={group.id === "complementary-book" || groups.length === 1}>
            <summary>
              <span className="resource-group-title">{group.label}</span>
              <span className="resource-group-count">{group.resources.length} {group.resources.length === 1 ? "recurso" : "recursos"}</span>
            </summary>
            <div className="resource-list">
              {group.resources.map(resource => <ResourceCard key={resource.id} resource={resource} compact />)}
            </div>
          </details>
        ))}
      </div>
    </>
  );
}
