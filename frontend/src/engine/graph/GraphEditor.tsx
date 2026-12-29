import { FaPlus, FaSearchMinus } from "react-icons/fa";
import type { CardNode, GraphEditorOptions } from "./types";
import { useGraphEngine } from "./useGraphEngine";
import IconButton from "../../ui/IconButton";
import { RiAlignItemHorizontalCenterFill, RiAlignItemVerticalCenterFill } from "react-icons/ri";
import { LuAlignCenter, LuAlignLeft, LuAlignRight } from "react-icons/lu";
import { Scrollbar } from "smooth-scrollbar-react";

type GraphEditorProps = {
	options: GraphEditorOptions;
};

const detailsPanelWidth = 320;

export default function GraphEditor({ options }: GraphEditorProps) {
	const engine = useGraphEngine(options);
	const selectedMenuCard = engine.selectedMenuCard;
	const canAlign = engine.selectedCardIds.length > 1;

	return (
		<div
			className="relative h-full w-full overflow-hidden bg-gray-900/40 text-white"
			style={{
				backgroundImage: "radial-gradient(circle, rgba(255,255,255,0.1) 1px, transparent 1px)",
				backgroundSize: `${Math.max(10, 24 * engine.viewport.zoom)}px ${Math.max(10, 24 * engine.viewport.zoom)}px`,
				backgroundPosition: `${engine.viewport.x}px ${engine.viewport.y}px`,
			}}
		>
			<div className="absolute inset-x-0 top-0 z-40 flex items-center gap-2 px-4 py-2">
				<IconButton
					icon={<FaPlus />}
					onClick={engine.addCard}
					activeClassName="border-amber-200/60 bg-pink-200/20 text-amber-200"
					inactiveClassName="border-white/10 bg-pink-200/15 text-slate-300"
					className="text-[10px] uppercase"
					iconClassName="w-3 h-3"
					aria-label="Add card"
				/>
				<IconButton
					icon={<FaSearchMinus />}
					onClick={engine.resetZoom}
					activeClassName="border-amber-200/60 bg-amber-200/20 text-amber-200"
					inactiveClassName="border-white/10 bg-yellow-200/15 text-slate-300"
					className="text-[10px] uppercase"
					iconClassName="w-3 h-3"
					aria-label="Reset zoom"
				/>
				<div className="h-4 border-l border-white/20" />
				<IconButton
					icon={<RiAlignItemVerticalCenterFill />}
					onClick={engine.alignHorizontalCenters}
					active={canAlign}
					activeClassName="border-cyan-300/60 bg-cyan-500/20 text-cyan-300"
					inactiveClassName="border-white/10 bg-cyan-500/10 text-slate-300"
					className="text-[10px] uppercase"
					iconClassName="h-4 w-4"
					aria-label="Align horizontally"
				/>
				<IconButton
					icon={<RiAlignItemHorizontalCenterFill />}
					onClick={engine.alignVerticalCenters}
					active={canAlign}
					activeClassName="border-green-300/60 bg-green-500/20 text-green-300"
					inactiveClassName="border-white/10 bg-green-500/10 text-slate-300"
					className="text-[10px] uppercase"
					iconClassName="h-4 w-4"
					aria-label="Align vertically"
				/>
				<div className="h-4 border-l border-white/20" />
				<IconButton
					icon={<LuAlignLeft />}
					onClick={engine.alignLeft}
					active={canAlign}
					activeClassName="border-gray-300/60 bg-gray-500/20 text-gray-300"
					inactiveClassName="border-white/10 bg-gray-500/10 text-slate-300"
					className="text-[10px] uppercase"
					iconClassName="h-4 w-4"
					aria-label="Align left"
				/>
				<IconButton
					icon={<LuAlignCenter />}
					onClick={engine.alignCenter}
					active={canAlign}
					activeClassName="border-gray-300/60 bg-gray-500/20 text-gray-300"
					inactiveClassName="border-white/10 bg-gray-500/10 text-slate-300"
					className="text-[10px] uppercase"
					iconClassName="h-4 w-4"
					aria-label="Align center"
				/>
				<IconButton
					icon={<LuAlignRight />}
					onClick={engine.alignRight}
					active={canAlign}
					activeClassName="border-gray-300/60 bg-gray-500/20 text-gray-300"
					inactiveClassName="border-white/10 bg-gray-500/10 text-slate-300"
					className="text-[10px] uppercase"
					iconClassName="h-4 w-4"
					aria-label="Align right"
				/>
			</div>

			<div
				ref={engine.canvasRef}
				className="absolute bottom-0 left-0 top-0 pt-12"
				style={{ right: `${detailsPanelWidth}px`, cursor: "grab" }}
				onMouseDown={engine.beginPan}
				onWheel={engine.handleWheel}
				onClick={(event) => {
					const target = event.target as HTMLElement;
					if (target.closest('[data-graph-card="true"]')) {
						return;
					}
					engine.onBackgroundClick();
				}}
				onDoubleClick={(event) => {
					const target = event.target as HTMLElement;
					if (target.closest('[data-graph-card="true"]')) {
						return;
					}
					engine.createCardAtCanvasClientPoint(event.clientX, event.clientY);
				}}
				onContextMenu={engine.openBackgroundContextMenu}
			>
				<svg className="absolute inset-0 h-full w-full overflow-visible">
					{engine.linkGeometry.map((edge) => (
						<path
							key={edge.id}
							d={edge.path}
							stroke={engine.hoveredLinkId === edge.id ? "rgba(56,189,248,0.95)" : "rgba(148, 163, 184, 0.7)"}
							strokeWidth={engine.hoveredLinkId === edge.id ? 2.8 : 2}
							fill="none"
							style={{ pointerEvents: "stroke" }}
							onMouseEnter={() => engine.keepHoveredLink(edge.id)}
							onMouseLeave={engine.clearHoveredLinkWithDelay}
						/>
					))}
				</svg>

				{engine.linkGeometry
					.filter((edge) => engine.hoveredLinkId === edge.id)
					.map((edge) => (
						<button
							key={`delete-${edge.id}`}
							data-link-delete="true"
							onClick={() => engine.removeLink(edge.id)}
							onMouseEnter={() => engine.keepHoveredLink(edge.id)}
							onMouseLeave={() => engine.clearHoveredLinkWithDelay()}
							className="absolute z-30 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-full border border-rose-400/60 bg-black/90 text-xs text-rose-300 hover:bg-rose-950"
							style={{ left: edge.deleteX, top: edge.deleteY }}
							title="Delete link"
						>
							×
						</button>
					))}

				<div
					className="absolute left-0 top-0"
					style={{
						transform: `translate(${engine.viewport.x}px, ${engine.viewport.y}px) scale(${engine.viewport.zoom})`,
						transformOrigin: "0 0",
					}}
				>
					{engine.cards.map((card) => (
						(() => {
							const hasEntity = Boolean(card.entityType) && card.entityId !== null && card.entityId !== undefined && card.entityId !== "";
							const customEntityContent = hasEntity && options.cardForEntity && card.entityType
								? options.cardForEntity(card.entityType, card.entityId as string | number, card)
								: null;
							const isFocused = engine.focusedCard?.id === card.id;
							const isSelected = engine.selectedCardIds.includes(card.id);

							return (
								<div
									key={card.id}
									data-graph-card="true"
									className={`absolute rounded-lg border bg-black/95 shadow-lg ${
										isFocused
											? "border-cyan-300/80 shadow-cyan-500/20"
											: isSelected
												? "border-amber-300/70"
												: "border-white/20"
									}`}
									style={{ left: card.x, top: card.y, width: engine.cardWidth }}
									onMouseDown={(event) => engine.beginCardDrag(event, card as CardNode)}
									onClick={(event) => engine.onCardClick(event, card as CardNode)}
									onDoubleClick={() => engine.onCardDoubleClick(card as CardNode)}
									onContextMenu={(event) => engine.openCardContextMenu(event, card.id)}
								>
									{customEntityContent ? (
										<div onContextMenu={(event) => engine.openCardContextMenu(event, card.id)}>{customEntityContent}</div>
									) : (
										<input
											value={card.title}
											onChange={(event) => engine.setCardTitle(card.id, event.target.value)}
											className="flex w-full cursor-move items-center justify-between rounded-md rounded-t-lg border border-white/15 border-b bg-black/40 px-2 py-1 text-sm text-slate-100 focus:border-white/40 focus:outline-none"
											placeholder="Class title"
											onMouseDown={(event) => engine.beginCardDrag(event, card as CardNode)}
											onContextMenu={(event) => engine.openCardContextMenu(event, card.id)}
										/>
									)}
								</div>
							);
						})()
					))}
				</div>
			</div>

			<div className="absolute bottom-0 right-0 top-0 w-80 border-l border-white/10 bg-black/40 pt-12 backdrop-blur-sm">
				<Scrollbar className="h-full">
					<div className="space-y-3 px-4 py-3">
						<div className="text-xs uppercase tracking-wide text-slate-400">Card details</div>
						<div className="rounded-md border border-white/10 bg-black/40 p-3 text-xs text-slate-300">
							Selected: <span className="text-slate-100">{engine.selectedCardIds.length}</span>
						</div>
						{engine.focusedCard ? (
							<div className="space-y-3 rounded-md border border-white/10 bg-black/50 p-3">
								<div>
									<div className="text-[11px] uppercase tracking-wide text-slate-400">Title</div>
									<div className="text-sm text-slate-100">{engine.focusedCard.title || "(empty)"}</div>
								</div>
								<div className="grid grid-cols-2 gap-2 text-xs text-slate-300">
									<div>
										<div className="text-[11px] uppercase tracking-wide text-slate-500">X</div>
										<div>{Math.round(engine.focusedCard.x)}</div>
									</div>
									<div>
										<div className="text-[11px] uppercase tracking-wide text-slate-500">Y</div>
										<div>{Math.round(engine.focusedCard.y)}</div>
									</div>
								</div>
								{engine.focusedCard.entityType && engine.focusedCard.entityId !== null && engine.focusedCard.entityId !== undefined && engine.focusedCard.entityId !== "" && (
									<>
										<div className="grid grid-cols-1 gap-2 text-xs text-slate-300">
											<div>
												<div className="text-[11px] uppercase tracking-wide text-slate-500">Entity type</div>
												<div>{engine.focusedCard.entityType}</div>
											</div>
											<div>
												<div className="text-[11px] uppercase tracking-wide text-slate-500">Entity id</div>
												<div>{String(engine.focusedCard.entityId)}</div>
											</div>
										</div>
										{options.detailsForEntity && engine.focusedCard.entityType && (
											<div className="rounded-md border border-white/10 bg-black/30 p-2 text-sm">
												{options.detailsForEntity(
													engine.focusedCard.entityType,
													engine.focusedCard.entityId as string | number,
													engine.focusedCard,
												)}
											</div>
										)}
									</>
								)}
							</div>
						) : (
							<div className="rounded-md border border-dashed border-white/15 bg-black/30 p-3 text-sm text-slate-400">
								Click a card to focus it. Shift + click to multi-select.
							</div>
						)}
					</div>
				</Scrollbar>
			</div>

			{engine.cardContextMenu && selectedMenuCard && (
				<div
					className="fixed z-50 min-w-36 rounded-md border border-white/15 bg-black/95 p-1 text-xs shadow-xl backdrop-blur"
					style={{ left: engine.cardContextMenu.x, top: engine.cardContextMenu.y }}
					onMouseDown={(event) => event.stopPropagation()}
				>
					{!engine.linkingFrom && (
						<button
							onClick={() => engine.beginLinkFrom(selectedMenuCard.id)}
							className="block w-full rounded px-3 py-1.5 text-left text-slate-100 hover:bg-white/10"
						>
							Link from
						</button>
					)}
					{engine.linkingFrom === selectedMenuCard.id && (
						<button
							onClick={engine.cancelLinking}
							className="block w-full rounded px-3 py-1.5 text-left text-amber-200 hover:bg-amber-500/20"
						>
							Cancel linking
						</button>
					)}
					{engine.linkingFrom && engine.linkingFrom !== selectedMenuCard.id && (
						<button
							onClick={() => engine.linkToCard(selectedMenuCard.id)}
							className="block w-full rounded px-3 py-1.5 text-left text-emerald-200 hover:bg-emerald-500/20"
						>
							Link to this card
						</button>
					)}
					<button
						onClick={() => engine.removeCard(selectedMenuCard.id)}
						className="block w-full rounded px-3 py-1.5 text-left text-rose-300 hover:bg-rose-500/20"
					>
						Delete card
					</button>
					<button
						onClick={engine.closeContextMenu}
						className="block w-full rounded px-3 py-1.5 text-left text-slate-300 hover:bg-white/10"
					>
						Close menu
					</button>
				</div>
			)}

			{engine.backgroundContextMenu && (
				<div
					className="fixed z-50 min-w-40 rounded-md border border-white/15 bg-black/95 p-1 text-xs shadow-xl backdrop-blur"
					style={{ left: engine.backgroundContextMenu.screenX, top: engine.backgroundContextMenu.screenY }}
					onMouseDown={(event) => event.stopPropagation()}
				>
					<button
						onClick={engine.createCardAtBackgroundMenuPoint}
						className="block w-full rounded px-3 py-1.5 text-left text-slate-100 hover:bg-white/10"
					>
						Create card here
					</button>
					<button
						onClick={engine.closeContextMenu}
						className="block w-full rounded px-3 py-1.5 text-left text-slate-300 hover:bg-white/10"
					>
						Close menu
					</button>
				</div>
			)}
		</div>
	);
}
