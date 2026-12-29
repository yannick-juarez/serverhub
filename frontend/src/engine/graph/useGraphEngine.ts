import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, WheelEvent as ReactWheelEvent } from "react";
import type {
	BackgroundContextMenuState,
	CardContextMenuState,
	CardNode,
	DragState,
	GraphEditorOptions,
	GraphSessionData,
	LinkEdge,
	LinkGeometry,
	Viewport,
} from "./types";

const pairKey = (from: string, to: string) => (from < to ? `${from}|${to}` : `${to}|${from}`);

const getCardAnchors = (card: CardNode, cardWidth: number, cardHeight: number) => {
	const halfWidth = cardWidth / 2;
	const halfHeight = cardHeight / 2;
	return [
		{ x: card.x + halfWidth, y: card.y },
		{ x: card.x + cardWidth, y: card.y + halfHeight },
		{ x: card.x + halfWidth, y: card.y + cardHeight },
		{ x: card.x, y: card.y + halfHeight },
	];
};

const getClosestAnchorPair = (source: CardNode, target: CardNode, cardWidth: number, cardHeight: number) => {
	const sourceAnchors = getCardAnchors(source, cardWidth, cardHeight);
	const targetAnchors = getCardAnchors(target, cardWidth, cardHeight);

	let best = {
		source: sourceAnchors[0],
		target: targetAnchors[0],
		distanceSquared: Number.POSITIVE_INFINITY,
	};

	for (const sourceAnchor of sourceAnchors) {
		for (const targetAnchor of targetAnchors) {
			const dx = targetAnchor.x - sourceAnchor.x;
			const dy = targetAnchor.y - sourceAnchor.y;
			const distanceSquared = dx * dx + dy * dy;
			if (distanceSquared < best.distanceSquared) {
				best = {
					source: sourceAnchor,
					target: targetAnchor,
					distanceSquared,
				};
			}
		}
	}

	return best;
};

const readSession = (storageKey: string): GraphSessionData | null => {
	if (typeof window === "undefined") {
		return null;
	}

	const raw = window.sessionStorage.getItem(storageKey);
	if (!raw) {
		return null;
	}

	try {
		const parsed = JSON.parse(raw) as GraphSessionData;
		if (!Array.isArray(parsed.cards) || !Array.isArray(parsed.links) || !parsed.viewport) {
			return null;
		}
		if (typeof parsed.nextId !== "number") {
			return null;
		}
		return parsed;
	} catch {
		return null;
	}
};

export const useGraphEngine = (options: GraphEditorOptions) => {
	const [initialSession] = useState<GraphSessionData | null>(() => readSession(options.storageKey));
	const canvasRef = useRef<HTMLDivElement | null>(null);
	const dragRef = useRef<DragState | null>(null);
	const skipNextCardClickRef = useRef(false);
	const clearHoveredLinkTimeoutRef = useRef<number | null>(null);
	const idRef = useRef(Math.max(initialSession?.nextId ?? 3, ...(initialSession?.cards ?? options.defaultCards)
		.map((card) => Number(/^node-(\d+)$/.exec(card.id)?.[1] ?? 0) + 1)));

	const [cards, setCards] = useState<CardNode[]>(() => initialSession?.cards ?? options.defaultCards);
	const [links, setLinks] = useState<LinkEdge[]>(() => initialSession?.links ?? options.defaultLinks);
	const [viewport, setViewport] = useState<Viewport>(() => initialSession?.viewport ?? { x: 0, y: 0, zoom: 1 });
	const [linkingFrom, setLinkingFrom] = useState<string | null>(null);
	const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
	const [cardContextMenu, setCardContextMenu] = useState<CardContextMenuState | null>(null);
	const [backgroundContextMenu, setBackgroundContextMenu] = useState<BackgroundContextMenuState | null>(null);
	const [focusedCardId, setFocusedCardId] = useState<string | null>(null);
	const [selectedCardIds, setSelectedCardIds] = useState<string[]>([]);

	const cardMap = useMemo(() => {
		const map = new Map<string, CardNode>();
		for (const card of cards) {
			map.set(card.id, card);
		}
		return map;
	}, [cards]);

	const screenToWorld = (screenX: number, screenY: number) => ({
		x: (screenX - viewport.x) / viewport.zoom,
		y: (screenY - viewport.y) / viewport.zoom,
	});

	const createCardAtWorld = (worldX: number, worldY: number) => {
		const nextId = `node-${idRef.current}`;
		idRef.current += 1;

		setCards((previous) => [
			...previous,
			{
				id: nextId,
				title: `Class ${idRef.current - 1}`,
				x: worldX,
				y: worldY,
			},
		]);
		setFocusedCardId(nextId);
		setSelectedCardIds([nextId]);
	};

	const createCardAtScreen = (screenX: number, screenY: number) => {
		const point = screenToWorld(screenX, screenY);
		createCardAtWorld(point.x - options.cardWidth / 2, point.y - options.cardHeight / 2);
	};

	const linkGeometry = useMemo<LinkGeometry[]>(() => {
		const worldToScreen = (worldX: number, worldY: number) => ({
			x: worldX * viewport.zoom + viewport.x,
			y: worldY * viewport.zoom + viewport.y,
		});
		const counts = new Map<string, number>();
		for (const link of links) {
			const key = pairKey(link.from, link.to);
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}

		const seen = new Map<string, number>();
		const geometry: LinkGeometry[] = [];

		for (const link of links) {
			const source = cardMap.get(link.from);
			const target = cardMap.get(link.to);
			if (!source || !target) {
				continue;
			}

			const shouldUseCenterAnchors = options.anchorMode === "center";
			const anchors = shouldUseCenterAnchors
				? {
						source: {
							x: source.x + options.cardWidth / 2,
							y: source.y + options.cardHeight / 2,
						},
						target: {
							x: target.x + options.cardWidth / 2,
							y: target.y + options.cardHeight / 2,
						},
				  }
				: getClosestAnchorPair(source, target, options.cardWidth, options.cardHeight);

			const key = pairKey(link.from, link.to);
			const index = seen.get(key) ?? 0;
			seen.set(key, index + 1);
			const total = counts.get(key) ?? 1;

			const start = worldToScreen(anchors.source.x, anchors.source.y);
			const end = worldToScreen(anchors.target.x, anchors.target.y);

			const dx = end.x - start.x;
			const dy = end.y - start.y;
			const length = Math.hypot(dx, dy) || 1;
			const perpendicularX = -dy / length;
			const perpendicularY = dx / length;
			const offset = (index - (total - 1) / 2) * options.linkSpread;

			const controlX = (start.x + end.x) / 2 + perpendicularX * offset;
			const controlY = (start.y + end.y) / 2 + perpendicularY * offset;
			const path = `M ${start.x} ${start.y} Q ${controlX} ${controlY} ${end.x} ${end.y}`;

			const deleteX = (start.x + 2 * controlX + end.x) / 4;
			const deleteY = (start.y + 2 * controlY + end.y) / 4;

			geometry.push({ id: link.id, path, deleteX, deleteY });
		}

		return geometry;
	}, [links, cardMap, viewport, options.cardWidth, options.cardHeight, options.linkSpread, options.anchorMode]);

	useEffect(() => {
		const handleMove = (event: MouseEvent) => {
			const state = dragRef.current;
			if (!state) {
				return;
			}

			if (state.type === "pan") {
				const deltaX = event.clientX - state.startClientX;
				const deltaY = event.clientY - state.startClientY;
				setViewport((previous) => ({
					...previous,
					x: state.startViewX + deltaX,
					y: state.startViewY + deltaY,
				}));
				return;
			}

			const dx = (event.clientX - state.startClientX) / state.zoom;
			const dy = (event.clientY - state.startClientY) / state.zoom;

			if (state.selectedStartById) {
				setCards((previous) =>
					previous.map((card) => {
						const start = state.selectedStartById?.[card.id];
						if (!start) {
							return card;
						}
						return {
							...card,
							x: start.x + dx,
							y: start.y + dy,
						};
					}),
				);
				return;
			}

			setCards((previous) =>
				previous.map((card) =>
					card.id === state.cardId
						? {
								...card,
								x: state.startCardX + dx,
								y: state.startCardY + dy,
						  }
						: card,
				),
			);
		};

		const handleUp = () => {
			dragRef.current = null;
		};

		window.addEventListener("mousemove", handleMove);
		window.addEventListener("mouseup", handleUp);
		return () => {
			window.removeEventListener("mousemove", handleMove);
			window.removeEventListener("mouseup", handleUp);
		};
	}, []);

	useEffect(() => {
		if (initialSession?.viewport) {
			return;
		}
		const container = canvasRef.current;
		if (!container) {
			return;
		}

		const rect = container.getBoundingClientRect();
		setViewport({
			x: rect.width / 2,
			y: rect.height / 2,
			zoom: 1,
		});
	}, [initialSession]);

	useEffect(() => {
		if (!linkingFrom || cardMap.has(linkingFrom)) {
			return;
		}
		setLinkingFrom(null);
	}, [linkingFrom, cardMap]);

	useEffect(() => {
		setFocusedCardId((previous) => (previous && cardMap.has(previous) ? previous : null));
		setSelectedCardIds((previous) => previous.filter((id) => cardMap.has(id)));
	}, [cardMap]);

	useEffect(() => {
		if (typeof window === "undefined") {
			return;
		}
		window.sessionStorage.setItem(
			options.storageKey,
			JSON.stringify({
				cards,
				links,
				viewport,
				nextId: idRef.current,
			}),
		);
	}, [cards, links, viewport, options.storageKey]);

	useEffect(() => {
		return () => {
			if (clearHoveredLinkTimeoutRef.current !== null) {
				window.clearTimeout(clearHoveredLinkTimeoutRef.current);
			}
		};
	}, []);

	const addCard = () => {
		const container = canvasRef.current;
		if (!container) {
			return;
		}
		const rect = container.getBoundingClientRect();
		createCardAtScreen(rect.width / 2, rect.height / 2);
	};

	const removeCard = (cardId: string) => {
		setCards((previous) => previous.filter((card) => card.id !== cardId));
		setLinks((previous) => previous.filter((link) => link.from !== cardId && link.to !== cardId));
		setLinkingFrom((previous) => (previous === cardId ? null : previous));
		setFocusedCardId((previous) => (previous === cardId ? null : previous));
		setSelectedCardIds((previous) => previous.filter((id) => id !== cardId));
		setCardContextMenu(null);
	};

	const setCardTitle = (cardId: string, title: string) => {
		setCards((previous) => previous.map((card) => (card.id === cardId ? { ...card, title } : card)));
	};

	const beginCardDrag = (event: ReactMouseEvent, card: CardNode) => {
		if (event.button !== 0) {
			return;
		}

		if (linkingFrom) {
			event.preventDefault();
			event.stopPropagation();
			skipNextCardClickRef.current = true;
			connectCard(card.id);
			setCardContextMenu(null);
			setBackgroundContextMenu(null);
			return;
		}

		event.stopPropagation();
		setCardContextMenu(null);
		setBackgroundContextMenu(null);

		if (event.shiftKey) {
			return;
		}

		const activeSelection = selectedCardIds.includes(card.id) ? selectedCardIds : [card.id];
		if (!selectedCardIds.includes(card.id)) {
			setSelectedCardIds([card.id]);
		}
		setFocusedCardId(card.id);

		const selectedStartById: Record<string, { x: number; y: number }> = {};
		for (const selectionId of activeSelection) {
			const selectedCard = cardMap.get(selectionId);
			if (selectedCard) {
				selectedStartById[selectionId] = { x: selectedCard.x, y: selectedCard.y };
			}
		}

		dragRef.current = {
			type: "card",
			cardId: card.id,
			startClientX: event.clientX,
			startClientY: event.clientY,
			startCardX: card.x,
			startCardY: card.y,
			zoom: viewport.zoom,
			selectedStartById: activeSelection.length > 1 ? selectedStartById : undefined,
		};
	};

	const onCardClick = (event: ReactMouseEvent, card: CardNode) => {
		if (skipNextCardClickRef.current) {
			skipNextCardClickRef.current = false;
			return;
		}

		setFocusedCardId(card.id);

		if (event.shiftKey) {
			setSelectedCardIds((previous) => {
				if (previous.includes(card.id)) {
					return previous.filter((id) => id !== card.id);
				}
				return [...previous, card.id];
			});
			return;
		}

		setSelectedCardIds([card.id]);
	};

	const onCardDoubleClick = (card: CardNode) => {
		if (!card.entityType || card.entityId === null || card.entityId === undefined || card.entityId === "") {
			return;
		}
		options.onCardClickedForEntity?.(card.entityType, card.entityId, card);
	};

	const beginPan = (event: ReactMouseEvent) => {
		if (event.button !== 0) {
			return;
		}
		setCardContextMenu(null);
		setBackgroundContextMenu(null);
		dragRef.current = {
			type: "pan",
			startClientX: event.clientX,
			startClientY: event.clientY,
			startViewX: viewport.x,
			startViewY: viewport.y,
		};
	};

	const onBackgroundClick = () => {
		setCardContextMenu(null);
		setBackgroundContextMenu(null);
		setFocusedCardId(null);
		setSelectedCardIds([]);
	};

	const openBackgroundContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
		event.preventDefault();
		const rect = event.currentTarget.getBoundingClientRect();
		const localX = event.clientX - rect.left;
		const localY = event.clientY - rect.top;
		const world = screenToWorld(localX, localY);

		setCardContextMenu(null);
		setBackgroundContextMenu({ x: world.x, y: world.y, screenX: event.clientX, screenY: event.clientY });
	};

	const createCardAtBackgroundMenuPoint = () => {
		if (!backgroundContextMenu) {
			return;
		}
		createCardAtWorld(backgroundContextMenu.x - options.cardWidth / 2, backgroundContextMenu.y - options.cardHeight / 2);
		setBackgroundContextMenu(null);
	};

	const createCardAtCanvasClientPoint = (clientX: number, clientY: number) => {
		const container = canvasRef.current;
		if (!container) {
			return;
		}
		const rect = container.getBoundingClientRect();
		createCardAtScreen(clientX - rect.left, clientY - rect.top);
	};

	const resetZoom = () => {
		setViewport((previous) => ({ ...previous, zoom: 1 }));
	};

	const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
		event.preventDefault();
		setCardContextMenu(null);
		setBackgroundContextMenu(null);

		const rect = event.currentTarget.getBoundingClientRect();
		const localX = event.clientX - rect.left;
		const localY = event.clientY - rect.top;

		const zoomFactor = event.deltaY > 0 ? 0.92 : 1.08;
		setViewport((previous) => {
			const nextZoom = Math.min(options.maxZoom, Math.max(options.minZoom, previous.zoom * zoomFactor));
			const worldX = (localX - previous.x) / previous.zoom;
			const worldY = (localY - previous.y) / previous.zoom;
			return { zoom: nextZoom, x: localX - worldX * nextZoom, y: localY - worldY * nextZoom };
		});
	};

	const connectCard = (targetCardId: string) => {
		if (!linkingFrom || linkingFrom === targetCardId) {
			setLinkingFrom(null);
			return;
		}

		const edgeId = `link-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
		setLinks((previous) => [...previous, { id: edgeId, from: linkingFrom, to: targetCardId }]);
		setLinkingFrom(null);
	};

	const removeLink = (linkId: string) => {
		setLinks((previous) => previous.filter((link) => link.id !== linkId));
	};

	const openCardContextMenu = (event: ReactMouseEvent, cardId: string) => {
		event.preventDefault();
		event.stopPropagation();
		setBackgroundContextMenu(null);
		setCardContextMenu({ cardId, x: event.clientX, y: event.clientY });
	};

	const beginLinkFrom = (cardId: string) => {
		setLinkingFrom(cardId);
		setCardContextMenu(null);
	};

	const linkToCard = (cardId: string) => {
		connectCard(cardId);
		setCardContextMenu(null);
	};

	const cancelLinking = () => {
		setLinkingFrom(null);
		setCardContextMenu(null);
	};

	const clearHoveredLinkWithDelay = () => {
		if (clearHoveredLinkTimeoutRef.current !== null) {
			window.clearTimeout(clearHoveredLinkTimeoutRef.current);
		}
		clearHoveredLinkTimeoutRef.current = window.setTimeout(() => {
			setHoveredLinkId(null);
		}, 120);
	};

	const keepHoveredLink = (linkId: string) => {
		if (clearHoveredLinkTimeoutRef.current !== null) {
			window.clearTimeout(clearHoveredLinkTimeoutRef.current);
			clearHoveredLinkTimeoutRef.current = null;
		}
		setHoveredLinkId(linkId);
	};

	const closeContextMenu = () => {
		setCardContextMenu(null);
		setBackgroundContextMenu(null);
	};

	const alignHorizontalCenters = () => {
		if (selectedCardIds.length < 2) {
			return;
		}
		const selectedSet = new Set(selectedCardIds);
		const selected = cards.filter((card) => selectedSet.has(card.id));
		if (selected.length < 2) {
			return;
		}

		const centerY = selected.reduce((sum, card) => sum + card.y + options.cardHeight / 2, 0) / selected.length;
		setCards((previous) =>
			previous.map((card) =>
				selectedSet.has(card.id)
					? {
							...card,
							y: centerY - options.cardHeight / 2,
					  }
					: card,
			),
		);
	};

	const alignVerticalCenters = () => {
		if (selectedCardIds.length < 2) {
			return;
		}
		const selectedSet = new Set(selectedCardIds);
		const selected = cards.filter((card) => selectedSet.has(card.id));
		if (selected.length < 2) {
			return;
		}

		const centerX = selected.reduce((sum, card) => sum + card.x + options.cardWidth / 2, 0) / selected.length;
		setCards((previous) =>
			previous.map((card) =>
				selectedSet.has(card.id)
					? {
							...card,
							x: centerX - options.cardWidth / 2,
					  }
					: card,
			),
		);
	};

	const alignLeft = () => {
		if (selectedCardIds.length < 2) {
			return;
		}
		const selectedSet = new Set(selectedCardIds);
		const selected = cards.filter((card) => selectedSet.has(card.id));
		if (selected.length < 2) {
			return;
		}

		const left = Math.min(...selected.map((card) => card.x));
		setCards((previous) => previous.map((card) => (selectedSet.has(card.id) ? { ...card, x: left } : card)));
	};

	const alignCenter = () => {
		if (selectedCardIds.length < 2) {
			return;
		}
		const selectedSet = new Set(selectedCardIds);
		const selected = cards.filter((card) => selectedSet.has(card.id));
		if (selected.length < 2) {
			return;
		}

		const centerX = selected.reduce((sum, card) => sum + card.x + options.cardWidth / 2, 0) / selected.length;
		setCards((previous) =>
			previous.map((card) =>
				selectedSet.has(card.id)
					? {
							...card,
							x: centerX - options.cardWidth / 2,
					  }
					: card,
			),
		);
	};

	const alignRight = () => {
		if (selectedCardIds.length < 2) {
			return;
		}
		const selectedSet = new Set(selectedCardIds);
		const selected = cards.filter((card) => selectedSet.has(card.id));
		if (selected.length < 2) {
			return;
		}

		const right = Math.max(...selected.map((card) => card.x + options.cardWidth));
		setCards((previous) => previous.map((card) => (selectedSet.has(card.id) ? { ...card, x: right - options.cardWidth } : card)));
	};

	const selectedMenuCard = cardContextMenu ? cardMap.get(cardContextMenu.cardId) : null;
	const focusedCard = focusedCardId ? cardMap.get(focusedCardId) ?? null : null;

	return {
		canvasRef,
		cards,
		viewport,
		linkingFrom,
		hoveredLinkId,
		cardContextMenu,
		backgroundContextMenu,
		linkGeometry,
		selectedMenuCard,
		focusedCard,
		selectedCardIds,
		cardWidth: options.cardWidth,
		cardHeight: options.cardHeight,
		addCard,
		removeCard,
		setCardTitle,
		beginCardDrag,
		onCardClick,
		onCardDoubleClick,
		beginPan,
		onBackgroundClick,
		openBackgroundContextMenu,
		createCardAtBackgroundMenuPoint,
		createCardAtCanvasClientPoint,
		handleWheel,
		resetZoom,
		removeLink,
		openCardContextMenu,
		beginLinkFrom,
		linkToCard,
		cancelLinking,
		clearHoveredLinkWithDelay,
		keepHoveredLink,
		closeContextMenu,
		alignHorizontalCenters,
		alignVerticalCenters,
		alignLeft,
		alignCenter,
		alignRight,
	};
};
