import type { GraphDocument } from "../../api/graphs";
import { takePublication, type Publication, type PublicationCategory } from "../../api/publications";
import { templates } from "./model";

/** A template of the gallery: made by Polarstar and part of the app, or published by someone on the platform. */
export type GalleryItem = {
  id: string; name: string; description: string; category: PublicationCategory;
  /** Kinds of its nodes, from left to right. */
  kinds: string[];
  /** Null for the official ones. */
  publication: Publication | null;
  load: () => Promise<GraphDocument>;
};
export type PublisherFilter = "all" | "official" | "community";

export const officialItems: GalleryItem[] = templates.flatMap(({ id, name, description, category, build }) => category === "blank" ? [] : [{
  id, name, description, category, publication: null, load: async () => build(),
  kinds: [...build().nodes].sort((a, b) => a.x - b.x || a.y - b.y).map((node) => node.kind),
}]);

export const communityItem = (publication: Publication): GalleryItem => ({
  id: `published:${publication.id}`, name: publication.title, description: publication.description, category: publication.category ?? "data",
  kinds: publication.outline.nodes ?? [], publication,
  load: async () => JSON.parse((await takePublication(publication.id)).body) as GraphDocument,
});

export const byPublisher = (item: GalleryItem, filter: PublisherFilter): boolean => filter === "all" || (filter === "official") === (item.publication === null);
/** What tints a template: its first output, or Tasks for automations, which have none. */
export const mainKind = ({ kinds, category }: GalleryItem): string => kinds.find((kind) => kind.startsWith("output.")) ?? (category === "tasks" ? "output.tasks" : "graph");
