// Header.tsx
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import HeaderWorkspaces from './Header/HeaderWorkspaces';
import { useLocation, useNavigate } from 'react-router-dom';
import { apps } from '../apps/index';
import { HiOutlineArchiveBox, HiOutlineCheck, HiOutlineChevronDown, HiOutlineExclamationCircle, HiOutlineLockClosed } from 'react-icons/hi2';
import { AppHeaderContext, type AppHeaderConfig } from './Header/appHeader';
import { handleMenuShortcut } from './Header/menuShortcuts';
import type { MenuConfig } from '../menus/MenuConfig';
import ShortcutKey from '../ui/ShortcutKey';
import FilePicker from '../ui/FilePicker';
import HistoryPicker from '../core/history/HistoryPicker';
import SharePicker from '../core/sharing/SharePicker';
import { useDisplaySettings } from '../core/displaySettingsContext';
import { formatDisplayClock } from '../core/displaySettings';
import { getAppSettingsSectionKey } from '../core/settings/registry';
import { useSettingsAccess } from '../core/settings/useSettingsAccess';
import { useEnvironments } from '../core/environments/context';
import ScrollArea from '../ui/ScrollArea';
import { READ_ONLY_REFUSED_EVENT } from '../api/http';
import Tooltip from '../ui/Tooltip';
import { useDockRecents } from './Header/useDockRecents';

const coreSettingsApp = {
  to: '/settings',
  title: 'SETTINGS',
  menus: [] as MenuConfig[],
};


const HeaderActionMenu = ({
  label,
  items,
}: {
  label: string;
  items: MenuConfig['items'];
}) => {
  return (
    <Menu as="div" className="relative flex flex-row justify-center items-center">
      <MenuButton
        type="button"
        className="uppercase text-xs text-white/80 hover:bg-white/10 px-3 py-1"
      >
        {label}
      </MenuButton>
        <MenuItems modal={false} className="absolute left-0 top-full z-50 mt-1 min-w-56 rounded-lg border border-white/10 bg-zinc-950/95 p-1 text-white shadow-xl backdrop-blur-md focus:outline-none">
          {items.map(({ name, shortcut, action, disabled }) => (
            <MenuItem key={name} disabled={disabled}>
              <button
                type="button"
                disabled={disabled}
                className="group flex w-full items-center gap-6 whitespace-nowrap rounded px-3 py-2 text-left text-xs data-[focus]:bg-white/10 disabled:cursor-not-allowed disabled:text-white/30"
                onClick={action}
              >
                {name}
                {shortcut && <ShortcutKey className="ml-auto">{shortcut}</ShortcutKey>}
              </button>
            </MenuItem>
          ))}
        </MenuItems>
    </Menu>
  );
};

/**
 * The top bar. `statusOnly` (the Desktop, part of the shell) keeps the status side — environment, profile, clock and
 * the page's status — without an app title or menus.
 */
/** Saved, Saving…, Unsaved changes: announced as it changes. */
const FileStatus = ({ status }: { status: NonNullable<AppHeaderConfig['fileStatus']> }) => <span role="status" aria-live="polite" aria-atomic="true"
  className={`flex min-w-0 items-center gap-1.5 ${status.tone === 'error' ? 'text-red-300' : status.tone === 'warning' ? 'text-amber-300' : 'text-gray-400'}`}>
  {status.tone === 'success' && <HiOutlineCheck aria-hidden="true" className="h-3 w-3 shrink-0 text-emerald-400" />}
  {status.tone === 'error' && <HiOutlineExclamationCircle aria-hidden="true" className="h-3 w-3 shrink-0" />}
  {status.tone === 'warning' && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
  {status.tone === 'pending' && <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 animate-spin rounded-full border border-current border-r-transparent" />}
  <span className="truncate">{status.text}</span>
</span>;

const Header: React.FC<{ opaque?: boolean; statusOnly?: boolean }> = ({ opaque = true, statusOnly = false }) => {
  const location = useLocation();
  const navigate = useNavigate();
  const appHeader = useContext(AppHeaderContext);
  const [now, setNow] = useState(() => new Date());
  const { settings: displaySettings } = useDisplaySettings();
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const intervalId = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));

    document.addEventListener('fullscreenchange', onFullscreenChange);
    onFullscreenChange();

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
    };
  }, []);

  const currentApp = useMemo(() => {
    return apps.find(app => {
      if (app.to === '/') {
        return location.pathname === '/';
      }
      return location.pathname.startsWith(app.to);
    }) ?? (location.pathname.startsWith('/settings') ? coreSettingsApp : undefined);
  }, [location.pathname]);

  const title = currentApp?.title || 'AI NETWORK OPERATIONS';
  const status = appHeader?.status;
  const selection = appHeader?.selection;
  const picker = appHeader?.picker;
  const pickerBarRef = useRef<HTMLDivElement>(null);
  const fileStatus = appHeader?.fileStatus;
  const history = appHeader?.history;
  const share = appHeader?.share;
  /** Something beside the picker: both sides then take the same width. */
  const hasSides = !!(fileStatus || history || share);
  const { active: environment, appAccess } = useEnvironments();
  const settingsAccess = useSettingsAccess();
  const readOnly = !!currentApp && 'id' in currentApp && appAccess(currentApp.id) === 'read';
  // Some apps save quietly: a refused change is always shown here, whatever the app says of it.
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    let timer: number | undefined;
    const show = () => { setRefused(true); window.clearTimeout(timer); timer = window.setTimeout(() => setRefused(false), 5000); };
    window.addEventListener(READ_ONLY_REFUSED_EVENT, show);
    return () => { window.removeEventListener(READ_ONLY_REFUSED_EVENT, show); window.clearTimeout(timer); };
  }, []);
  useDockRecents(currentApp && 'id' in currentApp ? currentApp.id : undefined, environment?.id, picker);
  const centered = !!(status || selection || picker);
  const actionMenus = useMemo(() => {
    const baseMenus = (appHeader?.menus ?? currentApp?.menus ?? []).map((menu) => ({
      ...menu,
      items: [...menu.items],
    }));
    const viewMenuIndex = baseMenus.findIndex((menu) => menu.label === 'View');
    const fullscreenItem = {
      name: 'Toggle fullscreen',
      shortcut: 'F11',
      action: () => {
        if (document.fullscreenElement) {
          document.exitFullscreen();
        } else {
          document.documentElement.requestFullscreen();
        }
      },
    };

    const settingsKey = currentApp && 'id' in currentApp ? getAppSettingsSectionKey(currentApp.id, settingsAccess) : null;
    const settingsItem = settingsKey
      ? { name: 'Open settings', action: () => navigate(`/settings/${settingsKey}`) }
      : null;
    const extraItems = settingsItem ? [fullscreenItem, settingsItem] : [fullscreenItem];

    if (viewMenuIndex === -1) {
      baseMenus.push({
        label: 'View',
        items: extraItems,
      });
      return baseMenus;
    }

    const viewMenu = baseMenus[viewMenuIndex];
    const missing = extraItems.filter((extra) => !viewMenu.items.some((item) => item.name === extra.name));
    if (missing.length) viewMenu.items = [...viewMenu.items, ...missing];

    return baseMenus;
  }, [currentApp, appHeader, navigate, settingsAccess]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleMenuShortcut(event, actionMenus);
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [actionMenus]);

  return (
    <div data-app-chrome="header" className="relative w-full left-0 right-0 z-[60]">
      <div className={`backdrop-blur-${opaque ? 'lg' : 'sm'} bg-black/${opaque ? '20' : '0'} flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 ${centered ? 'lg:grid lg:grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)]' : ''} ${opaque ? 'border-b' : ''} border-white/10 text-xs z-50 w-full`}>
        <div className={`flex items-center space-x-4 z-50 ${statusOnly ? 'min-h-[29px]' : ''}`}>
          {!statusOnly && <>
          <h1 className="text-xs font-bold text-white uppercase font-sans">{title}</h1>
          <div className="flex flex-row justify-center items-center z-50">
            {actionMenus?.map(({ label, items }, idx) => (
              <div className="flex flex-row justify-center items-center" key={idx}>
                <div className="h-4 w-px bg-white/20 mx-2" />
                <HeaderActionMenu label={label} items={items} />
              </div>
            ))}
          </div>
          </>}
        </div>
        {centered && <div className="flex min-w-0 max-w-full items-center justify-center gap-3 justify-self-center py-1">
          {picker && (
            // Three columns, the outer ones equally wide: the picker stays at the very centre of the bar.
            <div ref={pickerBarRef} className={`grid min-w-0 items-center ${hasSides ? 'grid-cols-[minmax(0,1fr)_minmax(0,auto)_minmax(0,1fr)] gap-x-1' : ''}`}>
              {hasSides && <div className="flex min-w-0 items-center justify-end">
                {(fileStatus || history) && <>
                  {history ? <HistoryPicker key={`${history.kind}:${history.id}`} {...history} saved={fileStatus?.tone === 'success'} centerOn={pickerBarRef}>
                    {fileStatus ? <FileStatus status={fileStatus} /> : <span className="truncate text-gray-400">History</span>}
                  </HistoryPicker> : <span className="flex min-w-0 max-w-56 px-2 text-[11px]"><FileStatus status={fileStatus!} /></span>}
                  <span aria-hidden="true" className="ml-1 h-3.5 w-px shrink-0 bg-white/15" />
                </>}
              </div>}
              <FilePicker {...picker} />
              {hasSides && <div className="flex min-w-0 items-center">
                {share && <>
                  <span aria-hidden="true" className="mr-1 h-3.5 w-px shrink-0 bg-white/15" />
                  <SharePicker key={`${share.kind}:${share.id}`} {...share} centerOn={pickerBarRef} />
                </>}
              </div>}
            </div>
          )}
          {status && (
            <div role="status" aria-live="polite" aria-atomic="true"
              className={status.text ? `flex min-w-0 items-center gap-1.5 ${selection ? 'border-r border-white/20 pr-3' : ''} ${status.tone === 'error' ? 'text-red-300' : status.tone === 'success' ? 'text-emerald-300' : 'text-gray-400'}` : 'sr-only'}>
              {status.tone === 'success' && <HiOutlineCheck aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
              {status.tone === 'error' && <HiOutlineExclamationCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />}
              {status.tone === 'pending' && <span aria-hidden="true" className="h-3 w-3 shrink-0 animate-spin rounded-full border border-current border-r-transparent" />}
              <span title={status.text} className="max-w-40 truncate text-xs">{status.text}</span>
            </div>
          )}
          {selection && (
            <Menu as="div" className="relative min-w-0">
              <MenuButton disabled={selection.disabled}
                aria-label={`${selection.label}: ${selection.options.find((option) => option.value === selection.value)?.label ?? selection.placeholder}`}
                className="flex max-w-60 items-center gap-2 rounded px-2 py-1 text-gray-200 hover:bg-white/10 disabled:opacity-50">
                <HiOutlineArchiveBox aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-300" />
                <span className="truncate font-semibold">{selection.options.find((option) => option.value === selection.value)?.label ?? selection.placeholder}</span>
                <HiOutlineChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              </MenuButton>
              <MenuItems modal={false} className="absolute right-0 top-full z-50 mt-1 w-72 max-w-[90vw] rounded-lg border border-white/10 bg-zinc-950/95 p-1 text-white shadow-xl backdrop-blur-md focus:outline-none">
                <ScrollArea label={selection.label} role="presentation" focusable={false} inertia={false} className="max-h-80">
                {selection.options.length ? selection.options.map((option) => (
                  <MenuItem key={option.value}>
                    <button type="button" aria-current={option.value === selection.value ? 'true' : undefined}
                      onClick={() => selection.onChange(option.value)}
                      className="flex w-full items-center gap-2 rounded px-3 py-2 text-left text-xs data-[focus]:bg-white/10">
                      <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{option.label}</span><span className="mt-1 block text-gray-400">{option.detail}</span></span>
                      {option.value === selection.value && <HiOutlineCheck aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-300" />}
                    </button>
                  </MenuItem>
                )) : <p className="px-3 py-2 text-xs text-gray-400">No contexts yet. Use File → New context.</p>}
                </ScrollArea>
              </MenuItems>
            </Menu>
          )}
        </div>}
        <div className="flex items-center justify-self-end space-x-2 z-50">
          {readOnly && (
            <Tooltip content={`Your group${environment?.group ? ` (${environment.group.name})` : ''} can look at this app but not change it.`}>
              <span tabIndex={0} role="status" className={`flex items-center gap-1 rounded border px-1.5 text-[11px] font-medium ${refused ? 'border-amber-300 bg-amber-300 text-black' : 'border-amber-300/30 bg-amber-500/10 text-amber-200'}`}>
                <HiOutlineLockClosed aria-hidden="true" className="h-3 w-3" />{refused ? 'Read only: change not saved' : 'Read only'}
              </span>
            </Tooltip>
          )}
          <div className='border-r border-gray-500 h-4'></div>
          <HeaderWorkspaces />
          {displaySettings.clockVisibility === 'always'
            || (displaySettings.clockVisibility === 'fullscreen' && isFullscreen) ? (
              <time
                dateTime={now.toISOString()}
                aria-label={formatDisplayClock(now, displaySettings.clockFormat)}
                className="ml-2 border-l border-gray-500 pl-3 font-medium tabular-nums text-white whitespace-nowrap"
              >
                {formatDisplayClock(now, displaySettings.clockFormat)}
              </time>
            ) : null}
        </div>
      </div>
    </div>
  );
};

export default Header;
