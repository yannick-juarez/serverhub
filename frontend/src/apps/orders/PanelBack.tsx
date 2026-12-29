import { HiOutlineArrowLeft } from 'react-icons/hi2';

/** Back to the panel opened before (an order opened from a customer, a product from an order…). */
export default function PanelBack({ label, onBack }: { label: string; onBack: () => void }) {
  return <button type="button" onClick={onBack}
    className="mb-3 inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-1 -ml-1.5 text-[11px] text-gray-400 transition hover:bg-white/10 hover:text-white">
    <HiOutlineArrowLeft className="h-3.5 w-3.5 shrink-0" /> <span className="truncate">Back to {label}</span>
  </button>;
}
