import { memo } from 'react';
import { InlineMarkdown } from '../MarkdownView';
import { EDGE_COLOR, edgeAppearance, SELECTED_COLOR } from './appearance';
import { COLORS, type DiagramColor, type DiagramNode, type EdgeStyle } from './model';

/** Sticky notes are paper-coloured, with dark text. */
const STICKY: Record<DiagramColor, string> = {
  neutral: 'bg-zinc-200 text-zinc-900', yellow: 'bg-yellow-200 text-yellow-950', blue: 'bg-sky-200 text-sky-950',
  green: 'bg-emerald-200 text-emerald-950', red: 'bg-rose-200 text-rose-950', violet: 'bg-violet-200 text-violet-950',
};

const Lines = ({ text, className = '' }: { text: string; className?: string }) => <div className={className}>
  {text.split('\n').map((line, index) => <div key={index} className="min-h-[1.25em] whitespace-pre-wrap break-words">
    <InlineMarkdown text={line} />
  </div>)}
</div>;

/** A UML class: name, then sections separated by `---` lines (attributes, methods…). */
function ClassBody({ text }: { text: string }) {
  const sections = text.split(/\n-{3,}\s*(?:\n|$)/);
  const [header, ...rest] = sections;
  const [name, ...stereotypes] = header.split('\n');
  return <div className="flex h-full flex-col">
    <div className="shrink-0 px-2 py-1.5 text-center">
      {stereotypes.map((line, index) => <div key={index} className="text-[10px] text-white/50"><InlineMarkdown text={line} /></div>)}
      <div className="truncate text-sm font-semibold text-white"><InlineMarkdown text={name} /></div>
    </div>
    {rest.map((section, index) => <Lines key={index} text={section}
      className="min-h-[1.25rem] border-t border-white/15 px-2 py-1 font-mono text-[11px] leading-snug text-gray-200" />)}
  </div>;
}

/** The look of a block, without any interaction. */
export const BlockVisual = memo(function BlockVisual({ node }: { node: DiagramNode }) {
  const color = COLORS[node.color];
  if (node.shape === 'ellipse' || node.shape === 'diamond') {
    return <div className="relative h-full w-full">
      <svg className="absolute inset-0 h-full w-full overflow-visible" viewBox={`0 0 ${node.width} ${node.height}`} preserveAspectRatio="none" aria-hidden="true">
        {node.shape === 'ellipse'
          ? <ellipse cx={node.width / 2} cy={node.height / 2} rx={node.width / 2} ry={node.height / 2} fill={color.fill} stroke={color.stroke} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          : <polygon points={`${node.width / 2},0 ${node.width},${node.height / 2} ${node.width / 2},${node.height} 0,${node.height / 2}`}
            fill={color.fill} stroke={color.stroke} strokeWidth={1.5} vectorEffect="non-scaling-stroke" />}
      </svg>
      <div className={`absolute inset-0 flex items-center justify-center overflow-hidden text-center text-sm text-gray-100 ${node.shape === 'diamond' ? 'px-[22%] py-[18%]' : 'px-[14%] py-2'}`}>
        <Lines text={node.text} />
      </div>
    </div>;
  }
  if (node.shape === 'class') {
    return <div className={`h-full w-full overflow-hidden rounded-md border ${color.block}`}><ClassBody text={node.text} /></div>;
  }
  if (node.shape === 'sticky') {
    return <div className={`h-full w-full overflow-hidden rounded-sm p-3 text-sm shadow-lg shadow-black/40 ${STICKY[node.color]}`}><Lines text={node.text} /></div>;
  }
  if (node.shape === 'text') {
    return <div className="flex h-full w-full items-center justify-center overflow-hidden text-center text-sm text-gray-100"><Lines text={node.text} /></div>;
  }
  return <div className={`flex h-full w-full items-center justify-center overflow-hidden border px-3 py-2 text-center text-sm text-gray-100 ${color.block} ${node.shape === 'rounded' ? 'rounded-[2rem]' : 'rounded-md'}`}>
    <Lines text={node.text} />
  </div>;
});

/** Arrowheads, UML triangles and diamonds, in the normal and the selected colour. */
export function EdgeMarkers() {
  return <defs>
    {([['n', EDGE_COLOR], ['s', SELECTED_COLOR]] as const).map(([suffix, color]) => <g key={suffix}>
      <marker id={`dg-arrow-${suffix}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
        <path d="M0,0 L10,5 L0,10 L2.5,5 z" fill={color} />
      </marker>
      <marker id={`dg-open-${suffix}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="10" markerHeight="10" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
        <path d="M1,1 L9,5 L1,9" fill="none" stroke={color} strokeWidth="1.5" />
      </marker>
      <marker id={`dg-triangle-${suffix}`} viewBox="0 0 12 12" refX="11" refY="6" markerWidth="14" markerHeight="14" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
        <path d="M1,1 L11,6 L1,11 z" fill="#09090b" stroke={color} strokeWidth="1.3" />
      </marker>
      <marker id={`dg-diamond-${suffix}`} viewBox="0 0 16 10" refX="1" refY="5" markerWidth="18" markerHeight="11" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
        <path d="M1,5 L8,1 L15,5 L8,9 z" fill={color} />
      </marker>
    </g>)}
  </defs>;
}

/** A small sample of a link style; it uses the markers the diagram canvas declares. */
export function EdgeStyleSample({ style }: { style: EdgeStyle }) {
  const look = edgeAppearance(style, false);
  return <svg width="44" height="12" viewBox="0 0 44 12" aria-hidden="true" className="shrink-0 overflow-visible">
    <line x1="4" y1="6" x2="40" y2="6" stroke={look.stroke} strokeWidth="1.5" strokeDasharray={look.dash} markerStart={look.start} markerEnd={look.end} />
  </svg>;
}
