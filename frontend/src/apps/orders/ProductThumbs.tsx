import { useState } from 'react';
import type { LinePreview } from '../../api/orders';

const sizes = { sm: 'h-7 w-7 text-[10px]', md: 'h-10 w-10 text-xs', lg: 'h-12 w-12 text-sm' } as const;

/** A product picture, or its initial on a tile when there is none or it fails to load. */
export function ProductThumb({ image, name, size = 'sm', className = '' }: { image?: string; name: string; size?: keyof typeof sizes; className?: string }) {
  const [failed, setFailed] = useState(false);
  const frame = `relative shrink-0 overflow-hidden rounded-md border border-white/10 bg-white/[0.04] ${sizes[size]} ${className}`;
  if (!image || failed) {
    return <span aria-hidden="true" className={`${frame} flex items-center justify-center font-semibold uppercase text-gray-500`}>{name.trim().charAt(0) || '·'}</span>;
  }
  return <span className={frame}>
    <img src={image} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)} className="h-full w-full object-cover" />
  </span>;
}

/**
 * The items of an order in a list row: pictures of the first lines (when any has one), then
 * "Mug ×2, Poster" and "+3 more · 7 items".
 */
export function ItemsSummary({ preview, lineCount, itemCount }: { preview: LinePreview[]; lineCount: number; itemCount: number }) {
  if (!lineCount && !itemCount) return <span className="text-gray-600">—</span>;
  const pictures = preview.some((line) => line.image);
  const names = preview.slice(0, 2).map((line) => `${line.name}${line.quantity !== 1 ? ` ×${line.quantity.toLocaleString('en-US')}` : ''}`).join(', ');
  const more = lineCount - Math.min(2, preview.length);
  return <span className="flex min-w-0 items-center gap-2.5">
    {pictures && <span className="flex shrink-0 gap-1">
      {preview.map((line, index) => <ProductThumb key={index} image={line.image} name={line.name} />)}
      {lineCount > preview.length && <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-white/10 bg-zinc-900 text-[10px] tabular-nums text-gray-400">
        +{lineCount - preview.length}
      </span>}
    </span>}
    <span className="min-w-0">
      <span className="block truncate text-gray-200" title={preview.map((line) => line.name).join(', ')}>{names || `${lineCount} line${lineCount > 1 ? 's' : ''}`}</span>
      <span className="block truncate text-[11px] text-gray-500">
        {more > 0 && !pictures ? `+${more} more · ` : ''}{itemCount.toLocaleString('en-US')} item{itemCount === 1 ? '' : 's'}
      </span>
    </span>
  </span>;
}
