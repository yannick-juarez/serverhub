import { HiOutlineArrowTopRightOnSquare, HiOutlineBuildingOffice2, HiOutlineGlobeAlt, HiOutlineLink, HiOutlineUserPlus } from "react-icons/hi2";
import type { FileOrigin, FileRole, ShareKind } from "../../api/shares";
import { copyText } from "../../ui/clipboard";
import type { ContextMenuItems } from "../../ui/ContextMenu";
import type { useToaster } from "../../ui/toaster-context";
import { shareLink } from "./model";
import { requestShare } from "./shareRequest";

/** What the context menu of every file that can be shared offers; `open` shows the file, its share panel follows. */
export function shareMenuItems({ kind, id, access, environmentId, toaster, open, from }: {
  kind: ShareKind; id: string; access: FileRole; environmentId: string | undefined; toaster: ReturnType<typeof useToaster>; open: () => void;
  /** The environment it comes from, when that is another one. */
  from?: FileOrigin | null;
}): ContextMenuItems {
  const link = () => shareLink(kind, id, environmentId);
  return [
    { label: "Open in a new tab", icon: <HiOutlineArrowTopRightOnSquare />, onSelect: () => { window.open(link(), "_blank", "noopener"); } },
    from?.openable && { label: `Open in ${from.name}`, icon: <HiOutlineBuildingOffice2 />, title: "Switches to the environment it belongs to", onSelect: () => { window.location.assign(shareLink(kind, id, from.id)); } },
    { type: "separator" },
    { label: access === "owner" ? "Share…" : "See who has access…", icon: <HiOutlineUserPlus />, onSelect: () => { open(); requestShare(kind, id); } },
    access === "owner" && { label: "Publish…", icon: <HiOutlineGlobeAlt />, title: "Offer a copy to every user of the platform", onSelect: () => { open(); requestShare(kind, id, "publish"); } },
    { label: "Copy link", icon: <HiOutlineLink />, onSelect: () => {
      copyText(link()).then(() => toaster.success("Link copied", { description: "It opens for the people who have access." }))
        .catch(() => toaster.error("The clipboard is not available"));
    } },
  ];
}
