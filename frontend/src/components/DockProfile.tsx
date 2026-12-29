import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Cookies from "js-cookie";
import { HiOutlineArrowRightOnRectangle, HiOutlineUserCircle } from "react-icons/hi2";
import { avatarSrc } from "../api/account";
import { getPreferences } from "../api/settings";
import { publishDisplayNames, useAccount } from "../core/account/context";
import { useEnvironments } from "../core/environments/context";
import Popover from "../ui/Popover";
import { UserAvatar } from "../ui/Users";
import { UserAvatarShapeContext } from "../ui/userAvatarContext";
import DockTooltip from "./DockTooltip";

const itemClass = "flex w-full items-center gap-2 px-4 py-2.5 text-left hover:bg-white/5 focus-visible:bg-white/10 focus-visible:outline-none";

/** Who is signed in, in the dock: a click shows a preview of the profile and leads to the account settings. */
const DockProfile = ({ isOpen }: { isOpen: boolean }) => {
  const navigate = useNavigate();
  const { account } = useAccount();
  const { active } = useEnvironments();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const environmentId = active?.id;

  // The names of the people of this environment, read by Messages and others.
  useEffect(() => {
    if (!environmentId) return;
    getPreferences().then(({ userDisplayNames }) => {
      if (userDisplayNames && typeof userDisplayNames === "object") publishDisplayNames(userDisplayNames as Record<string, string>);
    }).catch(() => undefined);
  }, [environmentId]);

  const username = account?.username ?? Cookies.get("user");
  const name = account?.displayName || username || "User";
  const photo = avatarSrc(account?.avatarUrl);
  const signOut = () => {
    setOpen(false);
    Cookies.remove("user");
    Cookies.remove("token");
    navigate("/login");
  };

  return <UserAvatarShapeContext.Provider value="round">
    <DockTooltip label={name} isOpen={isOpen} disabled={open}>
      <button ref={triggerRef} type="button" aria-label={`Profile of ${name}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}
        className="group mb-1 flex h-9 w-full items-center gap-2 text-white focus-visible:outline-none">
        <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full ring-inset transition group-hover:brightness-125 group-focus-visible:ring-2 group-focus-visible:ring-white/60 group-aria-expanded:ring-2 group-aria-expanded:ring-white/40">
          <UserAvatar name={name} photo={photo} />
        </span>
        {isOpen ? <span className="min-w-0 truncate text-sm font-semibold">{name}</span> : null}
      </button>
    </DockTooltip>
    <Popover anchorRef={triggerRef} open={open} onClose={() => setOpen(false)} side="right" align="end" label="Profile" className="w-72">
      <div className="flex items-center gap-3 border-b border-white/10 p-4">
        <UserAvatar name={name} photo={photo} size="lg" />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-white">{name}</p>
          {account?.title ? <p className="truncate text-gray-300">{account.title}</p> : null}
          {username && username !== name ? <p className="truncate text-gray-400">@{username}</p> : null}
          {account?.email ? <p className="truncate text-gray-400" title={account.email}>{account.email}</p> : null}
        </div>
      </div>
      <Link to="/settings/account" className={itemClass} onClick={() => setOpen(false)}><HiOutlineUserCircle aria-hidden="true" className="h-4 w-4 text-gray-400" />Account settings</Link>
      <button type="button" className={`${itemClass} border-t border-white/10 text-red-300`} onClick={signOut}><HiOutlineArrowRightOnRectangle aria-hidden="true" className="h-4 w-4" />Log out</button>
    </Popover>
  </UserAvatarShapeContext.Provider>;
};

export default DockProfile;
