import type { ReactNode } from "react";
import type { Dossier } from "../../api/dossiers";
import type { SceneNode } from "../../components/UI/TreeScene3D";
import { CoverCard, EntityCard, EventCard, ResourceCard, type DossierContext } from "./DossierCards";

/**
 * Bridge between the dossier schema (content.json) and the 3D scene:
 * groups become headings, entities/resources/events become UI-library cards.
 */
export function buildDossierTree(dossier: Dossier, folder: string, focus: (nodeId: string) => void): SceneNode {
    const context: DossierContext = {
        dossier,
        folder,
        entities: new Map(dossier.entities.map((entity) => [entity.id, entity])),
        resources: new Map(dossier.resources.map((resource) => [resource.id, resource])),
        events: new Map(dossier.events.map((event) => [event.id, event])),
        nodeIds: new Map(),
        focus,
    };
    const groups = new Map(dossier.groups.map((group) => [group.id, group]));
    const placed = new Set<string>();

    const leaf = (kind: "entity" | "resource" | "event", id: string, parentPath: string): SceneNode | null => {
        const nodeId = `${parentPath}/${kind}:${id}`;
        let content: ReactNode = null;
        if (kind === "entity") {
            const entity = context.entities.get(id);
            if (entity) content = <EntityCard entity={entity} context={context} />;
        } else if (kind === "resource") {
            const resource = context.resources.get(id);
            if (resource) content = <ResourceCard resource={resource} context={context} />;
        } else {
            const event = context.events.get(id);
            if (event) content = <EventCard event={event} context={context} />;
        }
        if (!content) return null;
        placed.add(id);
        if (!context.nodeIds.has(id)) context.nodeIds.set(id, nodeId);
        return { id: nodeId, content, children: [] };
    };

    const groupNode = (groupId: string, parentPath: string, ancestors: Set<string>): SceneNode | null => {
        const group = groups.get(groupId);
        if (!group || ancestors.has(groupId)) return null;
        const path = `${parentPath}/group:${groupId}`;
        const lineage = new Set(ancestors).add(groupId);
        const children = group.items.flatMap((item) => {
            const child = item.type === "group" ? groupNode(item.id, path, lineage) : leaf(item.type, item.id, path);
            return child ? [child] : [];
        });
        context.nodeIds.set(groupId, path);
        return { id: path, label: group.label, children };
    };

    const root = "dossier";
    const children: SceneNode[] = dossier.rootGroupIds.flatMap((id) => {
        const node = groupNode(id, root, new Set());
        return node ? [node] : [];
    });

    const timeline = dossier.events.flatMap((event) => leaf("event", event.id, `${root}/timeline`) ?? []);
    if (timeline.length) children.push({ id: `${root}/timeline`, label: "Timeline", children: timeline });

    // Entities only referenced indirectly (speakers, image subjects) still get a card.
    const looseEntities = dossier.entities
        .filter((entity) => !placed.has(entity.id))
        .flatMap((entity) => leaf("entity", entity.id, `${root}/entities`) ?? []);
    if (looseEntities.length) children.push({ id: `${root}/entities`, label: "Entities", children: looseEntities });

    // Images already used as entity portraits or covers are not repeated.
    const usedAsImage = new Set([
        dossier.coverResourceId,
        ...dossier.entities.map((entity) => entity.imageResourceId),
        ...dossier.resources.map((resource) => resource.coverResourceId),
    ]);
    const looseResources = dossier.resources
        .filter((resource) => !placed.has(resource.id) && !usedAsImage.has(resource.id))
        .flatMap((resource) => leaf("resource", resource.id, `${root}/unfiled`) ?? []);
    if (looseResources.length) children.push({ id: `${root}/unfiled`, label: "Unfiled", children: looseResources });

    return { id: root, content: <CoverCard context={context} />, children };
}
