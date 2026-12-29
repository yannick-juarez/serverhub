import { Fragment, memo, useMemo, type ReactNode } from 'react';
import { parseBlocks, parseInline, type Block, type Inline, type ListItem } from './markdown';

function renderInline(nodes: Inline[], keyPrefix = ''): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${keyPrefix}${index}`;
    switch (node.type) {
      case 'text': return <Fragment key={key}>{node.text}</Fragment>;
      case 'code': return <code key={key} className="rounded bg-white/10 px-1 py-0.5 font-mono text-[0.85em] text-amber-100">{node.text}</code>;
      case 'strong': return <strong key={key} className="font-semibold text-white">{renderInline(node.children, `${key}.`)}</strong>;
      case 'em': return <em key={key}>{renderInline(node.children, `${key}.`)}</em>;
      case 'strike': return <s key={key} className="text-white/50">{renderInline(node.children, `${key}.`)}</s>;
      case 'mark': return <mark key={key} className="rounded-sm bg-yellow-400/25 px-0.5 text-yellow-50">{renderInline(node.children, `${key}.`)}</mark>;
      case 'link': return <a key={key} href={node.href} target="_blank" rel="noopener noreferrer nofollow"
        className="text-sky-300 underline decoration-sky-300/40 underline-offset-2 hover:decoration-sky-300">{renderInline(node.children, `${key}.`)}</a>;
    }
  });
}

/** One line of inline Markdown (bold, italic, code, links…), as used inside diagram blocks. */
export const InlineMarkdown = memo(function InlineMarkdown({ text }: { text: string }) {
  return <>{renderInline(parseInline(text))}</>;
});

const lines = (content: Inline[][]) => content.map((line, index) =>
  <Fragment key={index}>{index > 0 && <br />}{renderInline(line)}</Fragment>);

const HEADINGS = {
  1: 'text-2xl font-bold tracking-tight text-white',
  2: 'text-xl font-semibold text-white',
  3: 'text-lg font-semibold text-white',
  4: 'text-base font-semibold text-white',
  5: 'text-sm font-semibold uppercase tracking-wide text-white/80',
  6: 'text-xs font-semibold uppercase tracking-widest text-white/60',
} as const;

function ListItemView({ item, ordered, onToggle }: { item: ListItem; ordered: boolean; onToggle?: (line: number) => void }) {
  const indent = { marginLeft: `${item.level * 1.25}rem` };
  if (item.checked !== undefined) {
    return <li style={indent} className="flex list-none items-start gap-2">
      <input type="checkbox" checked={item.checked} disabled={!onToggle} onChange={() => onToggle?.(item.line)}
        aria-label={item.checked ? 'Mark as not done' : 'Mark as done'}
        className="mt-[0.3em] h-4 w-4 shrink-0 cursor-pointer rounded-full accent-yellow-400 disabled:cursor-default" />
      <span className={item.checked ? 'text-white/40 line-through decoration-white/30' : ''}>{renderInline(item.content)}</span>
    </li>;
  }
  return <li style={indent} value={ordered ? item.number : undefined} className={`ml-5 pl-1 ${ordered ? 'list-decimal' : 'list-disc'} marker:text-white/40`}>
    {renderInline(item.content)}
  </li>;
}

function BlockView({ block, onToggle }: { block: Block; onToggle?: (line: number) => void }) {
  switch (block.type) {
    case 'heading': {
      const Tag = `h${block.level}` as const;
      return <Tag className={HEADINGS[block.level]}>{renderInline(block.content)}</Tag>;
    }
    case 'paragraph': return <p>{lines(block.lines)}</p>;
    case 'quote': return <blockquote className="border-l-2 border-yellow-400/50 pl-3 text-white/70">{lines(block.lines)}</blockquote>;
    case 'divider': return <hr className="border-white/15" />;
    case 'code': return <pre className="overflow-x-auto rounded-lg border border-white/10 bg-white/5 p-3 font-mono text-xs leading-relaxed text-gray-200">
      <code>{block.text}</code>
    </pre>;
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return <Tag className="space-y-1">
        {block.items.map((item) => <ListItemView key={item.line} item={item} ordered={block.ordered} onToggle={onToggle} />)}
      </Tag>;
    }
  }
}

/** Renders a note. `onToggleChecklist` makes checklist boxes clickable; it receives the item's line index. */
function MarkdownView({ source, onToggleChecklist, className = '' }: {
  source: string; onToggleChecklist?: (line: number) => void; className?: string;
}) {
  const blocks = useMemo(() => parseBlocks(source), [source]);
  return <div className={`space-y-3 break-words text-sm leading-relaxed text-gray-200 ${className}`}>
    {blocks.map((block, index) => <BlockView key={index} block={block} onToggle={onToggleChecklist} />)}
  </div>;
}

export default memo(MarkdownView);
