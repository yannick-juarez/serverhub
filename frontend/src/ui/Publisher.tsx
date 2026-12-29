import { HiCheckBadge } from "react-icons/hi2";
import Polarstar from "../components/Polarstar";
import { UserAvatar } from "./Users";

/** Who published something: a person, or Polarstar itself with the blue check that nobody else gets. */
export default function Publisher({ name, photo, official = false, className = "" }: { name?: string; photo?: string; official?: boolean; className?: string }) {
  if (!official) return <span className={`flex min-w-0 items-center gap-1.5 text-[11px] text-gray-400 ${className}`}>
    <UserAvatar name={name ?? ""} photo={photo} size="xs" />
    <span className="truncate">{name}</span>
  </span>;
  return <span className={`flex min-w-0 items-center gap-1.5 text-[11px] text-gray-300 ${className}`}>
    <span aria-hidden="true" className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded border border-white/15 bg-black text-white"><Polarstar size={13} thickness={2} /></span>
    <span className="truncate font-medium">Polarstar</span>
    <span title="Official: made and maintained by Polarstar" className="-ml-0.5 flex shrink-0 items-center gap-0.5 text-blue-400"><HiCheckBadge aria-hidden="true" className="h-4 w-4" />Official</span>
  </span>;
}
