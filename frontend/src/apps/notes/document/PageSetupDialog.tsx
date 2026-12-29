import { useId, useState } from 'react';
import Input from '../../../components/Input';
import Button from '../../../ui/Button';
import Modal from '../../../ui/Modal';
import SegmentedControl from '../../../ui/SegmentedControl';
import Select from '../../../ui/Select';
import Toggle from '../../../ui/Toggle';
import { MARGIN_PRESETS, MAX_MARGIN, MIN_MARGIN, PAGE_SIZES, type PageMargins, type PageSetup, type PageSize } from './model';

type Preset = keyof typeof MARGIN_PRESETS;
const SIDES = ['top', 'bottom', 'left', 'right'] as const;
const presetOf = (margins: PageMargins): Preset | 'custom' =>
  (Object.keys(MARGIN_PRESETS) as Preset[]).find((key) => SIDES.every((side) => MARGIN_PRESETS[key].margins[side] === margins[side])) ?? 'custom';

/** Paper, margins, header, footer and page numbers. */
export default function PageSetupDialog({ page, onSave, onClose }: { page: PageSetup; onSave: (page: PageSetup) => void; onClose: () => void }) {
  const [draft, setDraft] = useState(page);
  const [margins, setMargins] = useState<Record<keyof PageMargins, string>>(() => ({
    top: String(page.margins.top), right: String(page.margins.right), bottom: String(page.margins.bottom), left: String(page.margins.left),
  }));
  const id = useId();
  const change = (changes: Partial<PageSetup>) => setDraft((previous) => ({ ...previous, ...changes }));
  const parsed = Object.fromEntries(SIDES.map((side) => [side, Number(margins[side].replace(',', '.'))])) as PageMargins;
  const isValid = SIDES.every((side) => margins[side].trim() && parsed[side] >= MIN_MARGIN && parsed[side] <= MAX_MARGIN);
  const paper = PAGE_SIZES[draft.size];
  const [width, height] = draft.orientation === 'portrait' ? [paper.width, paper.height] : [paper.height, paper.width];
  const ratio = 150 / Math.max(width, height);
  const shown = isValid ? parsed : page.margins;

  return <Modal open size="md" title="Page setup" onClose={onClose}>
    <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); if (isValid) { onSave({ ...draft, margins: parsed }); onClose(); } }}>
      <div className="flex flex-col gap-6 sm:flex-row">
        <div className="min-w-0 flex-1 space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <Select<PageSize> label="Paper" showLabel className="w-44" value={draft.size} onChange={(size) => change({ size })}
              options={(Object.keys(PAGE_SIZES) as PageSize[]).map((value) => ({ value, label: PAGE_SIZES[value].label, description: `${PAGE_SIZES[value].width} × ${PAGE_SIZES[value].height} mm` }))} />
            <SegmentedControl label="Orientation" value={draft.orientation} onChange={(orientation) => change({ orientation })}
              options={[{ value: 'portrait', label: 'Portrait' }, { value: 'landscape', label: 'Landscape' }]} />
          </div>
          <SegmentedControl label="Margins" value={isValid ? presetOf(parsed) : 'custom'}
            onChange={(preset) => {
              if (preset === 'custom') return;
              const next = MARGIN_PRESETS[preset].margins;
              setMargins({ top: String(next.top), right: String(next.right), bottom: String(next.bottom), left: String(next.left) });
            }}
            options={[...(Object.keys(MARGIN_PRESETS) as Preset[]).map((value) => ({ value, label: MARGIN_PRESETS[value].label })), { value: 'custom' as const, label: 'Custom', disabled: true }]} />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {SIDES.map((side) => <label key={side} className="space-y-1.5 text-xs text-gray-300">
              <span className="block">{side[0].toUpperCase() + side.slice(1)} (mm)</span>
              <Input inputMode="decimal" value={margins[side]} aria-invalid={!(parsed[side] >= MIN_MARGIN && parsed[side] <= MAX_MARGIN)}
                onChange={(event) => setMargins((previous) => ({ ...previous, [side]: event.target.value }))} />
            </label>)}
          </div>
          {!isValid && <p role="alert" className="text-xs text-red-300">Margins go from {MIN_MARGIN} to {MAX_MARGIN} mm.</p>}
        </div>
        <div aria-hidden="true" className="flex w-44 shrink-0 items-center justify-center self-center">
          <div className="relative bg-white" style={{ width: width * ratio, height: height * ratio }}>
            <div className="absolute border border-dashed border-gray-400" style={{ top: shown.top * ratio, right: shown.right * ratio, bottom: shown.bottom * ratio, left: shown.left * ratio }} />
          </div>
        </div>
      </div>
      <div className="grid gap-4 border-t border-white/10 pt-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`${id}-header`} className="block text-xs text-gray-300">Header</label>
          <Input id={`${id}-header`} value={draft.header} maxLength={200} placeholder="Text at the top of every page" onChange={(event) => change({ header: event.target.value })} />
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${id}-footer`} className="block text-xs text-gray-300">Footer</label>
          <Input id={`${id}-footer`} value={draft.footer} maxLength={200} placeholder="Text at the bottom of every page" onChange={(event) => change({ footer: event.target.value })} />
        </div>
        <SegmentedControl label="Page numbers" value={draft.pageNumbers} onChange={(pageNumbers) => change({ pageNumbers })}
          options={[{ value: 'none', label: 'None' }, { value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }]} />
        <Toggle label="Different first page" description="No header, footer or number on the cover." checked={draft.bareFirstPage} onChange={(bareFirstPage) => change({ bareFirstPage })} />
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button type="submit" disabled={!isValid}>Apply</Button>
      </div>
    </form>
  </Modal>;
}
