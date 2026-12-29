import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { ChainedCommands, Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import {
  LuAlignCenter, LuAlignJustify, LuAlignLeft, LuAlignRight, LuBaseline, LuBold, LuHighlighter, LuImage, LuIndentDecrease, LuIndentIncrease,
  LuItalic, LuLink, LuList, LuListChecks, LuListOrdered, LuMinus, LuRedo2, LuRemoveFormatting, LuSeparatorHorizontal, LuStrikethrough,
  LuSubscript, LuSuperscript, LuTable, LuTextQuote, LuTrash2, LuUnderline, LuUndo2,
} from 'react-icons/lu';
import Input from '../../../components/Input';
import Button from '../../../ui/Button';
import IconButton from '../../../ui/IconButton';
import Popover from '../../../ui/Popover';
import SegmentedControl from '../../../ui/SegmentedControl';
import Select from '../../../ui/Select';
import { normalizeLink } from './links';
import { DEFAULT_FONT, DEFAULT_SIZE, FONTS, FONT_SIZES, matchFont } from './fonts';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? '⌘' : 'Ctrl+';
const toolClass = 'border-transparent text-gray-300 hover:border-white/10 hover:bg-white/5 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent';
const activeClass = 'border-yellow-400/30 bg-yellow-400/15 text-yellow-200';

type Style = 'normal' | 'title' | 'subtitle' | 'h1' | 'h2' | 'h3' | 'h4' | 'code';
const STYLES: Array<{ value: Style; label: string }> = [
  { value: 'normal', label: 'Normal' }, { value: 'title', label: 'Title' }, { value: 'subtitle', label: 'Subtitle' },
  { value: 'h1', label: 'Heading 1' }, { value: 'h2', label: 'Heading 2' }, { value: 'h3', label: 'Heading 3' }, { value: 'h4', label: 'Heading 4' },
  { value: 'code', label: 'Code' },
];
/** Sizes of the styles in document.css, in points: what the size field shows until the text has its own. */
const STYLE_SIZES: Record<Style, number> = { normal: DEFAULT_SIZE, title: 28, subtitle: 14, h1: 20, h2: 16, h3: 13, h4: 11, code: 9 };
const SPACINGS = ['1', '1.15', '1.3', '1.5', '2', '2.5'];
const DEFAULT_SPACING = '1.3';
const TEXT_COLORS = ['#111111', '#595959', '#a3a3a3', '#b91c1c', '#c2410c', '#a16207', '#15803d', '#0f766e', '#1d4ed8', '#6d28d9', '#be185d', '#ffffff'];
const HIGHLIGHTS = ['#fef08a', '#bbf7d0', '#a5f3fc', '#bfdbfe', '#ddd6fe', '#fbcfe8', '#fecaca', '#fed7aa', '#e5e5e5'];

const Group = ({ label, children }: { label: string; children: ReactNode }) =>
  <div role="group" aria-label={label} className="flex items-center gap-0.5 border-r border-white/10 pr-1.5 last:border-r-0">{children}</div>;

function Tool({ label, shortcut, icon, active = false, disabled = false, onClick }: {
  label: string; shortcut?: string; icon: ReactElement; active?: boolean; disabled?: boolean; onClick: () => void;
}) {
  return <IconButton icon={icon} aria-label={label} title={shortcut ? `${label} (${shortcut})` : label} aria-pressed={active} disabled={disabled}
    active={active} activeClassName={activeClass} inactiveClassName={toolClass} sizeClassName="h-7 w-7"
    // Keep the selection of the page: a mouse press on the button must not take the focus.
    onMouseDown={(event: React.MouseEvent) => event.preventDefault()} onClick={onClick} />;
}

function Swatches({ label, icon, colors, value, clearLabel, disabled, onPick }: {
  label: string; icon: ReactElement; colors: string[]; value: string | null; clearLabel: string; disabled: boolean; onPick: (color: string | null) => void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const pick = (color: string | null) => { setOpen(false); onPick(color); };
  return <>
    <button ref={anchor} type="button" aria-label={label} title={label} aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
      onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(!open)}
      className={`relative inline-flex h-7 w-7 items-center justify-center rounded-lg border transition [&>svg]:h-4 [&>svg]:w-4 ${toolClass}`}>
      {icon}
      <span aria-hidden="true" className="absolute bottom-0.5 left-1.5 right-1.5 h-[3px] rounded-full" style={{ backgroundColor: value ?? 'transparent' }} />
    </button>
    <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} label={label} className="w-max p-2.5">
      <div className="grid grid-cols-6 gap-1.5">
        {colors.map((color) => <button key={color} type="button" aria-label={`${label} ${color}`} aria-pressed={value === color} onClick={() => pick(color)}
          className={`h-6 w-6 rounded-md border transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 ${value === color ? 'border-white ring-1 ring-white' : 'border-white/20'}`} style={{ backgroundColor: color }} />)}
      </div>
      <Button size="sm" variant="secondary" className="mt-2.5 w-full" onClick={() => pick(null)}>{clearLabel}</Button>
    </Popover>
  </>;
}

/** Rows × columns, chosen on a small grid. */
function TablePicker({ disabled, onPick }: { disabled: boolean; onPick: (rows: number, cols: number) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  return <>
    <button ref={anchor} type="button" aria-label="Insert table" title="Insert table" aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
      onMouseDown={(event) => event.preventDefault()} onClick={() => setOpen(!open)}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition ${toolClass}`}><LuTable className="h-4 w-4" /></button>
    <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} label="Insert table" className="w-max p-2.5">
      <div className="grid grid-cols-8 gap-1">
        {Array.from({ length: 48 }, (_item, index) => {
          const rows = Math.floor(index / 8) + 1;
          const cols = (index % 8) + 1;
          return <button key={index} type="button" aria-label={`${rows} rows, ${cols} columns`} onPointerEnter={() => setSize({ rows, cols })} onFocus={() => setSize({ rows, cols })}
            onClick={() => { setOpen(false); onPick(rows, cols); }}
            className={`h-4 w-4 rounded-sm border focus:outline-none ${rows <= size.rows && cols <= size.cols ? 'border-yellow-300 bg-yellow-400/40' : 'border-white/20 bg-white/5'}`} />;
        })}
      </div>
      <p aria-hidden="true" className="mt-2 text-center text-gray-400">{size.rows} × {size.cols}</p>
    </Popover>
  </>;
}

function LinkTool({ editor, active, disabled, open, onOpen }: { editor: Editor; active: boolean; disabled: boolean; open: boolean; onOpen: (open: boolean) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={anchor} type="button" aria-label="Link" title={`Link (${mod}K)`} aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
      onMouseDown={(event) => event.preventDefault()} onClick={() => onOpen(!open)}
      className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition ${active ? activeClass : toolClass}`}><LuLink className="h-4 w-4" /></button>
    <Popover anchorRef={anchor} open={open} onClose={() => onOpen(false)} label="Link" className="w-80 p-3">
      <LinkForm editor={editor} active={active} onDone={() => onOpen(false)} />
    </Popover>
  </>;
}
function LinkForm({ editor, active, onDone }: { editor: Editor; active: boolean; onDone: () => void }) {
  const [value, setValue] = useState(() => String(editor.getAttributes('link').href ?? ''));
  const [invalid, setInvalid] = useState(false);
  return <form className="space-y-2" onSubmit={(event) => {
    event.preventDefault();
    const href = normalizeLink(value);
    if (!href) { setInvalid(true); return; }
    onDone();
    if (editor.state.selection.empty && !active) editor.chain().focus().insertContent({ type: 'text', text: value.trim(), marks: [{ type: 'link', attrs: { href } }] }).unsetMark('link').run();
    else editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
  }}>
    <Input autoFocus aria-label="Address" placeholder="https://… or an email address" value={value} aria-invalid={invalid} onChange={(event) => { setValue(event.target.value); setInvalid(false); }} />
    {invalid && <p role="alert" className="text-red-300">Enter a web or email address.</p>}
    <div className="flex justify-end gap-2">
      {active && <Button size="sm" variant="secondary" onClick={() => { onDone(); editor.chain().focus().extendMarkRange('link').unsetLink().run(); }}>Remove link</Button>}
      <Button size="sm" type="submit">Apply</Button>
    </div>
  </form>;
}

export default function DocumentToolbar({ editor, readOnly, linkOpen, onLinkOpen, onInsertImage }: {
  editor: Editor; readOnly: boolean; linkOpen: boolean; onLinkOpen: (open: boolean) => void; onInsertImage: () => void;
}) {
  const state = useEditorState({ editor, selector: ({ editor: current }) => {
    const text = current.getAttributes('textStyle');
    const style: Style = current.isActive('paragraph', { variant: 'title' }) ? 'title' : current.isActive('paragraph', { variant: 'subtitle' }) ? 'subtitle'
      : current.isActive('codeBlock') ? 'code' : ([1, 2, 3, 4] as const).map((level) => current.isActive('heading', { level }) ? `h${level}` as const : null).find(Boolean) ?? 'normal';
    const block = current.isActive('heading') ? current.getAttributes('heading') : current.getAttributes('paragraph');
    return {
      style, font: matchFont(text.fontFamily as string) ?? (style === 'code' ? 'Cousine' : DEFAULT_FONT), size: String(parseFloat(String(text.fontSize ?? '')) || STYLE_SIZES[style]),
      color: (text.color as string | undefined) ?? null, highlight: current.isActive('highlight') ? (current.getAttributes('highlight').color as string | null) ?? HIGHLIGHTS[0] : null,
      align: (block.textAlign as string | null) ?? 'left', spacing: block.lineSpacing ? String(block.lineSpacing) : DEFAULT_SPACING,
      bold: current.isActive('bold'), italic: current.isActive('italic'), underline: current.isActive('underline'), strike: current.isActive('strike'),
      sub: current.isActive('subscript'), sup: current.isActive('superscript'), link: current.isActive('link'),
      bullet: current.isActive('bulletList'), number: current.isActive('orderedList'), task: current.isActive('taskList'), quote: current.isActive('blockquote'),
      table: current.isActive('table'), image: current.isActive('image'),
      imageWidth: String(current.getAttributes('image').width ?? 'original'), imageAlign: (current.getAttributes('image').align as string | undefined) ?? 'left', imageAlt: String(current.getAttributes('image').alt ?? ''),
      canUndo: current.can().undo(), canRedo: current.can().redo(), canMerge: current.can().mergeCells(), canSplit: current.can().splitCell(),
    };
  } });
  const run = (apply: (chain: ChainedCommands) => ChainedCommands) => apply(editor.chain().focus()).run();
  // Dropdowns give the focus back to their trigger when they close: return to the page after that.
  const runLater = (apply: (chain: ChainedCommands) => ChainedCommands) => { window.setTimeout(() => run(apply), 0); };
  const setStyle = (style: Style) => runLater((chain) => style === 'normal' ? chain.setVariant(null)
    : style === 'title' || style === 'subtitle' ? chain.setVariant(style)
      : style === 'code' ? chain.setCodeBlock() : chain.setHeading({ level: Number(style[1]) as 1 | 2 | 3 | 4 }));
  const indent = (step: 1 | -1) => {
    const item = editor.isActive('taskItem') ? 'taskItem' : editor.isActive('listItem') ? 'listItem' : null;
    run((chain) => !item ? chain.changeIndent(step) : step > 0 ? chain.sinkListItem(item) : chain.liftListItem(item));
  };
  const sizes = FONT_SIZES.map((size) => ({ value: String(size), label: String(size) }));
  if (!sizes.some((size) => size.value === state.size)) sizes.push({ value: state.size, label: state.size });
  const spacings = SPACINGS.includes(state.spacing) ? SPACINGS : [...SPACINGS, state.spacing];
  const off = readOnly;

  return <div className="shrink-0 border-b border-white/10">
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-x-1.5 gap-y-1 pb-1.5">
      <Group label="History">
        <Tool label="Undo" shortcut={`${mod}Z`} icon={<LuUndo2 />} disabled={off || !state.canUndo} onClick={() => run((chain) => chain.undo())} />
        <Tool label="Redo" shortcut={`${mod}Shift+Z`} icon={<LuRedo2 />} disabled={off || !state.canRedo} onClick={() => run((chain) => chain.redo())} />
      </Group>
      <Group label="Text style">
        <Select<Style> label="Paragraph style" size="sm" className="w-28" searchable={false} options={STYLES} value={state.style} disabled={off} onChange={setStyle} />
        <Select label="Font" size="sm" className="w-28" searchable={false} disabled={off} value={state.font} options={FONTS.map(({ family, hint }) => ({ value: family, label: family, description: hint }))}
          onChange={(font) => runLater((chain) => chain.setFontFamily(font))} />
        <Select label="Size" size="sm" className="w-[4.5rem]" searchable={false} disabled={off} value={state.size} options={sizes.sort((a, b) => Number(a.value) - Number(b.value))}
          onChange={(size) => runLater((chain) => chain.setFontSize(`${size}pt`))} />
      </Group>
      <Group label="Characters">
        <Tool label="Bold" shortcut={`${mod}B`} icon={<LuBold />} active={state.bold} disabled={off} onClick={() => run((chain) => chain.toggleBold())} />
        <Tool label="Italic" shortcut={`${mod}I`} icon={<LuItalic />} active={state.italic} disabled={off} onClick={() => run((chain) => chain.toggleItalic())} />
        <Tool label="Underline" shortcut={`${mod}U`} icon={<LuUnderline />} active={state.underline} disabled={off} onClick={() => run((chain) => chain.toggleUnderline())} />
        <Tool label="Strikethrough" shortcut={`${mod}Shift+S`} icon={<LuStrikethrough />} active={state.strike} disabled={off} onClick={() => run((chain) => chain.toggleStrike())} />
        <Tool label="Subscript" icon={<LuSubscript />} active={state.sub} disabled={off} onClick={() => run((chain) => chain.unsetSuperscript().toggleSubscript())} />
        <Tool label="Superscript" icon={<LuSuperscript />} active={state.sup} disabled={off} onClick={() => run((chain) => chain.unsetSubscript().toggleSuperscript())} />
        <Swatches label="Text color" icon={<LuBaseline />} colors={TEXT_COLORS} value={state.color} clearLabel="Automatic" disabled={off}
          onPick={(color) => runLater((chain) => color ? chain.setColor(color) : chain.unsetColor())} />
        <Swatches label="Highlight" icon={<LuHighlighter />} colors={HIGHLIGHTS} value={state.highlight} clearLabel="No highlight" disabled={off}
          onPick={(color) => runLater((chain) => color ? chain.setHighlight({ color }) : chain.unsetHighlight())} />
        <Tool label="Clear formatting" icon={<LuRemoveFormatting />} disabled={off} onClick={() => run((chain) => chain.unsetAllMarks().setLineSpacing(null).unsetTextAlign())} />
      </Group>
      <Group label="Paragraph">
        {([['left', 'Align left', <LuAlignLeft key="l" />, 'L'], ['center', 'Center', <LuAlignCenter key="c" />, 'E'], ['right', 'Align right', <LuAlignRight key="r" />, 'R'], ['justify', 'Justify', <LuAlignJustify key="j" />, 'J']] as const)
          .map(([value, label, icon, key]) => <Tool key={value} label={label} shortcut={`${mod}Shift+${key}`} icon={icon} active={state.align === value} disabled={off || state.image} onClick={() => run((chain) => chain.setTextAlign(value))} />)}
        <Select label="Line spacing" size="sm" className="w-[4.75rem]" searchable={false} disabled={off} value={state.spacing}
          options={spacings.map((value) => ({ value, label: `${value}×` }))} onChange={(value) => runLater((chain) => chain.setLineSpacing(value === DEFAULT_SPACING ? null : Number(value)))} />
      </Group>
      <Group label="Lists">
        <Tool label="Bulleted list" shortcut={`${mod}Shift+8`} icon={<LuList />} active={state.bullet} disabled={off} onClick={() => run((chain) => chain.toggleBulletList())} />
        <Tool label="Numbered list" shortcut={`${mod}Shift+7`} icon={<LuListOrdered />} active={state.number} disabled={off} onClick={() => run((chain) => chain.toggleOrderedList())} />
        <Tool label="Checklist" shortcut={`${mod}Shift+9`} icon={<LuListChecks />} active={state.task} disabled={off} onClick={() => run((chain) => chain.toggleTaskList())} />
        <Tool label="Decrease indent" icon={<LuIndentDecrease />} disabled={off} onClick={() => indent(-1)} />
        <Tool label="Increase indent" icon={<LuIndentIncrease />} disabled={off} onClick={() => indent(1)} />
        <Tool label="Quote" icon={<LuTextQuote />} active={state.quote} disabled={off} onClick={() => run((chain) => chain.toggleBlockquote())} />
      </Group>
      <Group label="Insert">
        <LinkTool editor={editor} active={state.link} disabled={off} open={linkOpen} onOpen={onLinkOpen} />
        <Tool label="Insert picture" icon={<LuImage />} disabled={off} onClick={onInsertImage} />
        <TablePicker disabled={off || state.table} onPick={(rows, cols) => runLater((chain) => chain.insertTable({ rows, cols, withHeaderRow: true }))} />
        <Tool label="Horizontal line" icon={<LuMinus />} disabled={off} onClick={() => run((chain) => chain.setHorizontalRule())} />
        <Tool label="Page break" shortcut={`${mod}Enter`} icon={<LuSeparatorHorizontal />} disabled={off || state.table} onClick={() => run((chain) => chain.insertPageBreak())} />
      </Group>
    </div>
    {state.table && !state.image && !off && <div role="toolbar" aria-label="Table" className="flex flex-wrap items-center gap-1 border-t border-white/10 py-1.5">
      <span className="px-1 text-xs text-gray-400">Table</span>
      {([
        ['Row above', (chain) => chain.addRowBefore()], ['Row below', (chain) => chain.addRowAfter()], ['Column left', (chain) => chain.addColumnBefore()], ['Column right', (chain) => chain.addColumnAfter()],
        ['Delete row', (chain) => chain.deleteRow()], ['Delete column', (chain) => chain.deleteColumn()], ['Header row', (chain) => chain.toggleHeaderRow()],
      ] as Array<[string, (chain: ChainedCommands) => ChainedCommands]>).map(([label, apply]) =>
        <Button key={label} size="sm" variant="secondary" onMouseDown={(event) => event.preventDefault()} onClick={() => run(apply)}>{label}</Button>)}
      <Button size="sm" variant="secondary" disabled={!state.canMerge && !state.canSplit} onMouseDown={(event) => event.preventDefault()}
        onClick={() => run((chain) => state.canMerge ? chain.mergeCells() : chain.splitCell())}>{state.canMerge || !state.canSplit ? 'Merge cells' : 'Split cell'}</Button>
      <Button size="sm" variant="destructive" onMouseDown={(event) => event.preventDefault()} onClick={() => run((chain) => chain.deleteTable())}><LuTrash2 aria-hidden="true" className="h-3.5 w-3.5" /> Delete table</Button>
    </div>}
    {state.image && !off && <div role="toolbar" aria-label="Picture" className="flex flex-wrap items-center gap-2 border-t border-white/10 py-1.5">
      <span className="px-1 text-xs text-gray-400">Picture</span>
      <SegmentedControl label="Picture width" hideLabel value={state.imageWidth}
        options={[...['25', '50', '75', '100'].map((value) => ({ value, label: `${value}%` })), { value: 'original', label: 'Original' }]}
        onChange={(value) => editor.commands.updateAttributes('image', { width: value === 'original' ? null : Number(value) })} />
      <SegmentedControl label="Picture alignment" hideLabel value={state.imageAlign}
        options={[{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]}
        onChange={(align) => editor.commands.updateAttributes('image', { align })} />
      <input aria-label="Picture description" placeholder="Description, for screen readers" maxLength={300} value={state.imageAlt}
        onChange={(event) => editor.commands.updateAttributes('image', { alt: event.target.value })}
        className="h-7 w-56 rounded-md border border-white/10 bg-white/5 px-2 text-xs text-white placeholder:text-gray-500 focus:outline-none focus:ring-2 focus:ring-white/30" />
      <Button size="sm" variant="destructive" onClick={() => run((chain) => chain.deleteSelection())}><LuTrash2 aria-hidden="true" className="h-3.5 w-3.5" /> Remove</Button>
    </div>}
  </div>;
}
