import type { ReactNode } from "react";

export type CardNode = {
	id: string;
	title: string;
	x: number;
	y: number;
	entityType?: string | null;
	entityId?: string | number | null;
};

export type LinkEdge = {
	id: string;
	from: string;
	to: string;
};

export type Viewport = {
	x: number;
	y: number;
	zoom: number;
};

export type DragState =
	| {
			type: "pan";
			startClientX: number;
			startClientY: number;
			startViewX: number;
			startViewY: number;
	  }
	| {
			type: "card";
			cardId: string;
			startClientX: number;
			startClientY: number;
			startCardX: number;
			startCardY: number;
			zoom: number;
			selectedStartById?: Record<string, { x: number; y: number }>;
	  };

export type GraphSessionData = {
	cards: CardNode[];
	links: LinkEdge[];
	viewport: Viewport;
	nextId: number;
};

export type CardContextMenuState = {
	cardId: string;
	x: number;
	y: number;
};

export type BackgroundContextMenuState = {
	x: number;
	y: number;
	screenX: number;
	screenY: number;
};

export type LinkGeometry = {
	id: string;
	path: string;
	deleteX: number;
	deleteY: number;
};

export type GraphEditorOptions = {
	storageKey: string;
	cardWidth: number;
	cardHeight: number;
	minZoom: number;
	maxZoom: number;
	linkSpread: number;
	anchorMode?: "center" | "side";
	cardForEntity?: (entityType: string, entityId: string | number, card: CardNode) => ReactNode;
	detailsForEntity?: (entityType: string, entityId: string | number, card: CardNode) => ReactNode;
	onCardClickedForEntity?: (entityType: string, entityId: string | number, card: CardNode) => void;
	defaultCards: CardNode[];
	defaultLinks: LinkEdge[];
};
