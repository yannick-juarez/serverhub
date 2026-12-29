import { useId } from 'react';
import {
  LuAlignCenterHorizontal, LuAlignCenterVertical, LuAlignEndHorizontal, LuAlignEndVertical, LuAlignStartHorizontal,
  LuAlignStartVertical, LuArrowLeftRight, LuCopy, LuTrash2,
} from 'react-icons/lu';
import Input from '../../../components/Input';
import Button from '../../../ui/Button';
import IconButton from '../../../ui/IconButton';
import ScrollArea from '../../../ui/ScrollArea';
import { SHAPE_ICONS } from './appearance';
import { EdgeStyleSample } from './DiagramShapes';
import {
  COLORS, EDGE_STYLES, SHAPES, type Alignment, type Diagram, type DiagramColor, type DiagramEdge, type DiagramNode,
  type DiagramShape, type EdgeStyle,
} from './model';

const heading = 'text-xs font-semibold uppercase tracking-widest text-white/40';
const field = 'w-full rounded-lg border border-white/10 bg-zinc-900 p-2 text-sm text-white placeholder:text-white/30 focus:border-white/30 focus:outline-none';
const choice = (active: boolean) => `border ${active ? 'border-yellow-400/40 bg-yellow-400/10 text-yellow-200' : 'border-white/10 text-white/60 hover:bg-white/5 hover:text-white'}`;

const ALIGNMENTS: Array<{ value: Alignment; label: string; icon: React.ReactElement }> = [
  { value: 'left', label: 'Align left', icon: <LuAlignStartVertical /> },
  { value: 'center', label: 'Align centres horizontally', icon: <LuAlignCenterVertical /> },
  { value: 'right', label: 'Align right', icon: <LuAlignEndVertical /> },
  { value: 'top', label: 'Align top', icon: <LuAlignStartHorizontal /> },
  { value: 'middle', label: 'Align centres vertically', icon: <LuAlignCenterHorizontal /> },
  { value: 'bottom', label: 'Align bottom', icon: <LuAlignEndHorizontal /> },
];

function ColorChoice({ value, onChange }: { value: DiagramColor | null; onChange: (color: DiagramColor) => void }) {
  return <fieldset className="space-y-2">
    <legend className={`${heading} mb-2`}>Color</legend>
    <div className="flex flex-wrap gap-2">
      {(Object.keys(COLORS) as DiagramColor[]).map((color) => <button key={color} type="button" aria-label={COLORS[color].label} title={COLORS[color].label}
        aria-pressed={value === color} onClick={() => onChange(color)}
        className={`h-6 w-6 rounded-md border-2 ${COLORS[color].swatch} ${value === color ? 'border-white' : 'border-transparent opacity-70 hover:opacity-100'}`} />)}
    </div>
  </fieldset>;
}

/** Right column of the diagram editor: edits what is selected, or explains how to draw. */
export default function DiagramInspector({ diagram, nodes, edge, onNodes, onEdge, onAlign, onDuplicate, onDelete }: {
  diagram: Diagram;
  nodes: DiagramNode[];
  edge: DiagramEdge | null;
  /** Changes every selected block; `coalesce` merges successive keystrokes into one undo step. */
  onNodes: (change: Partial<Pick<DiagramNode, 'shape' | 'color' | 'text'>>, coalesce?: string) => void;
  onEdge: (change: Partial<Pick<DiagramEdge, 'style' | 'label' | 'from' | 'to'>>, coalesce?: string) => void;
  onAlign: (alignment: Alignment) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}) {
  const textId = useId();
  const labelId = useId();
  const single = nodes.length === 1 ? nodes[0] : null;
  const sharedColor = nodes.length && nodes.every((node) => node.color === nodes[0].color) ? nodes[0].color : null;
  const sharedShape = nodes.length && nodes.every((node) => node.shape === nodes[0].shape) ? nodes[0].shape : null;

  return <aside aria-label="Diagram inspector" className="flex min-h-0 w-full shrink-0 flex-col border-t border-white/10 pt-3 lg:w-64 lg:border-l lg:border-t-0 lg:pl-3 lg:pt-0">
    <ScrollArea label="Inspector" className="min-h-0 flex-1" contentClassName="space-y-5 pb-4 pr-2">
      {edge ? <>
        <h2 className="text-sm font-semibold">Link</h2>
        <fieldset className="space-y-1">
          <legend className={`${heading} mb-2`}>Style</legend>
          {EDGE_STYLES.map((style) => <button key={style.value} type="button" aria-pressed={edge.style === style.value}
            onClick={() => onEdge({ style: style.value as EdgeStyle })}
            className={`flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-xs transition ${choice(edge.style === style.value)}`}>
            <EdgeStyleSample style={style.value} /> {style.label}
          </button>)}
        </fieldset>
        <div className="space-y-2">
          <label htmlFor={labelId} className={heading}>Label</label>
          <Input id={labelId} value={edge.label} maxLength={120} placeholder="e.g. uses, 1..*, yes"
            onChange={(event) => onEdge({ label: event.target.value }, `label-${edge.id}`)} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => onEdge({ from: edge.to, to: edge.from })}>
            <LuArrowLeftRight aria-hidden="true" className="h-3.5 w-3.5" /> Reverse
          </Button>
          <Button size="sm" variant="destructive" onClick={onDelete}><LuTrash2 aria-hidden="true" className="h-3.5 w-3.5" /> Delete</Button>
        </div>
      </> : nodes.length > 0 ? <>
        <h2 className="text-sm font-semibold">{single ? 'Block' : `${nodes.length} blocks`}</h2>
        <fieldset>
          <legend className={`${heading} mb-2`}>Shape</legend>
          <div className="grid grid-cols-4 gap-1">
            {SHAPES.map((shape) => <IconButton key={shape.value} icon={SHAPE_ICONS[shape.value]} aria-label={shape.label} title={shape.label}
              aria-pressed={sharedShape === shape.value} sizeClassName="h-8 w-full"
              className={choice(sharedShape === shape.value)} onClick={() => onNodes({ shape: shape.value as DiagramShape })} />)}
          </div>
        </fieldset>
        <ColorChoice value={sharedColor} onChange={(color) => onNodes({ color })} />
        {single && <div className="space-y-2">
          <label htmlFor={textId} className={heading}>Text</label>
          <textarea id={textId} value={single.text} rows={single.shape === 'class' ? 7 : 3} maxLength={4000}
            onChange={(event) => onNodes({ text: event.target.value }, `text-${single.id}`)}
            className={`${field} ${single.shape === 'class' ? 'font-mono text-xs' : ''}`} />
          <p className="text-[11px] leading-relaxed text-white/40">
            {single.shape === 'class' ? 'First line: class name. A --- line starts the next section (attributes, methods).'
              : 'Supports **bold**, *italic* and `code`. Double-click the block to edit in place.'}
          </p>
        </div>}
        {nodes.length > 1 && <fieldset>
          <legend className={`${heading} mb-2`}>Align</legend>
          <div className="grid grid-cols-6 gap-1">
            {ALIGNMENTS.map((alignment) => <IconButton key={alignment.value} icon={alignment.icon} aria-label={alignment.label} title={alignment.label}
              sizeClassName="h-8 w-full" className={choice(false)} onClick={() => onAlign(alignment.value)} />)}
          </div>
        </fieldset>}
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={onDuplicate}><LuCopy aria-hidden="true" className="h-3.5 w-3.5" /> Duplicate</Button>
          <Button size="sm" variant="destructive" onClick={onDelete}><LuTrash2 aria-hidden="true" className="h-3.5 w-3.5" /> Delete</Button>
        </div>
      </> : <>
        <h2 className="text-sm font-semibold">Diagram</h2>
        <p className="text-xs text-white/60">{diagram.nodes.length} block{diagram.nodes.length === 1 ? '' : 's'} · {diagram.edges.length} link{diagram.edges.length === 1 ? '' : 's'}</p>
        <ul className="space-y-2 text-xs leading-relaxed text-white/50">
          <li><span className="text-white/80">Double-click</span> the canvas to add a block, or pick a shape in the toolbar.</li>
          <li><span className="text-white/80">Drag a dot</span> on the side of a block onto another block to link them, or into empty space to create a linked block.</li>
          <li><span className="text-white/80">Double-click</span> a block or a link to edit its text.</li>
          <li><span className="text-white/80">Shift-drag</span> to select several blocks; drag the canvas to move around, Ctrl/⌘ + wheel to zoom.</li>
          <li><span className="text-white/80">Ctrl/⌘ Z, C, V, D</span> undo, copy, paste, duplicate. <span className="text-white/80">Delete</span> removes the selection.</li>
        </ul>
      </>}
    </ScrollArea>
  </aside>;
}
