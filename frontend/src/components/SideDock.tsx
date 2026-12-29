import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import Cookies from 'js-cookie';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { apps, type AppDefinition } from '../apps/index';
import { preloadInBackground } from '../apps/preload';
import { getMe, getPreferences, patchPreferences, type PreferencesResponse } from '../api/settings';
import {
    APP_PREFERENCES_UPDATED_EVENT,
    APP_VISIBILITY_PREF_KEY,
    announceAppPreferences,
    getAppEnabledMap,
    getAppVisibilityMap,
    isAppEnabled,
    isAppVisible,
    RENAMED_APPS,
} from '../core/applications/preferences';
import { isNativeApp } from '../core/applications/native';
import { clampDragOffset, dropTargetIndex, moveById, reorderWithin, slideOffset, type DockSlot } from '../core/applications/dockOrder';
import { readDockRecents, requestDockOpen } from '../core/applications/dockRecents';
import { getAppSettingsSectionKey } from '../core/settings/registry';
import { useContextMenu, type ContextMenuItems } from '../ui/useContextMenu';
import { useToaster } from '../ui/toaster-context';
import { updateEnvironment } from '../api/environments';
import { useDisplaySettings } from '../core/displaySettingsContext';
import { useEnvironments } from '../core/environments/context';
import { useSettingsAccess } from '../core/settings/useSettingsAccess';
import ScrollArea from '../ui/ScrollArea';
import ShortcutKey from '../ui/ShortcutKey';

import DockProfile from './DockProfile';
import DockTooltip from './DockTooltip';
import Polarstar from './Polarstar';

import { FaMagnifyingGlass } from 'react-icons/fa6';
import {
    HiOutlineAdjustmentsHorizontal,
    HiOutlineCog6Tooth,
    HiOutlineComputerDesktop,
    HiOutlineDocument,
    HiOutlineEyeSlash,
    HiOutlinePlay,
    HiOutlineSparkles,
} from 'react-icons/hi2';
import { COPILOT_SHORTCUT_LABEL, useCopilot } from '../core/copilot/context';

const accentWhite = {
    background: 'bg-white/10',
    text: 'text-white'
}

const accentColor = accentWhite;

const SIDE_DOCK_NAV_ORDER_PREF_KEY = 'sideDockNavOrderByUser';

type NavOrderByUser = Record<string, string[]>;

function isStringArray(value: unknown): value is string[] {
    return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function readNavOrderByUser(preferences: PreferencesResponse | null): NavOrderByUser {
    const raw = preferences?.[SIDE_DOCK_NAV_ORDER_PREF_KEY];

    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return {};
    }

    return Object.fromEntries(
        Object.entries(raw).filter(([, value]) => isStringArray(value))
            // A renamed app keeps its place in the dock.
            .map(([user, order]) => [user, (order as string[]).map((id) => RENAMED_APPS[id] ?? id)]),
    ) as NavOrderByUser;
}

function orderNavItems(items: AppDefinition[], preferredOrder?: string[] | null): AppDefinition[] {
    if (!preferredOrder || preferredOrder.length === 0) {
        return items;
    }

    const itemsById = new Map(items.map((item) => [item.id, item]));
    const orderedItems: AppDefinition[] = [];

    preferredOrder.forEach((id) => {
        const item = itemsById.get(id);

        if (item) {
            orderedItems.push(item);
            itemsById.delete(id);
        }
    });

    items.forEach((item) => {
        if (itemsById.has(item.id)) {
            orderedItems.push(item);
        }
    });

    return orderedItems;
}

/** The app a path belongs to, matched like the header does. */
function appIdAt(pathname: string): string | undefined {
    return apps.find((app) => (app.to === '/' ? pathname === '/' : pathname.startsWith(app.to)))?.id;
}

type DragState = {
    id: string;
    pointerId: number;
    startY: number;
    dy: number;
    /** The pointer moved past the threshold: the item follows it. Until then a release is a plain click. */
    active: boolean;
    /** Escape was pressed: the drag is over but the release must not open the app. */
    cancelled: boolean;
    slots: DockSlot[];
};

const DRAG_THRESHOLD_PX = 4;

/** Swallows the click that ends a drag, so dropping an app does not also open it. */
function swallowNextClick() {
    const swallow = (event: Event) => {
        event.preventDefault();
        event.stopPropagation();
    };
    window.addEventListener('click', swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 300);
}

type ShellLinkProps = {
    to: string;
    label: string;
    icon: ReactNode;
    isActive: boolean;
    isOpen: boolean;
};

/** An entry of the shell itself (Desktop, Apps, Settings): a plain outlined tile, like Copilot's, without an app color. */
const ShellLink = ({ to, label, icon, isActive, isOpen }: ShellLinkProps) => {
    const iconOnly = useDisplaySettings().settings.dockStyle === 'icon';

    return (
        <DockTooltip label={label} isOpen={isOpen}>
            <Link
                to={to}
                aria-label={label}
                aria-current={isActive ? 'page' : undefined}
                draggable={false}
                className="group flex items-center gap-2 h-9 text-white text-lg cursor-pointer"
            >
                <span className={`flex items-center justify-center size-[34px] shrink-0 rounded-lg border hover:bg-white/10 group-aria-[current=page]:bg-white/10 [&_svg]:size-5 ${iconOnly ? 'border-transparent' : 'border-white/10 group-aria-[current=page]:border-white/30'}`}>{icon}</span>
                <span
                    className={`text-sm font-semibold whitespace-nowrap transition-opacity duration-300 ${
                        isOpen ? 'opacity-100' : 'hidden'
                    }`}
                >{label}</span>
            </Link>
        </DockTooltip>
    );
};

type AppLinkProps = {
    app: AppDefinition;
    isOpen: boolean;
    tooltipDisabled?: boolean;
};

const AppLink = ({ app, isOpen, tooltipDisabled }: AppLinkProps) => {
    const iconOnly = useDisplaySettings().settings.dockStyle === 'icon';
    const isSelected = window.location.pathname === app.to;

    return (
        <DockTooltip label={app.label} isOpen={isOpen} disabled={tooltipDisabled}>
            <Link
                to={app.to}
                aria-label={app.label}
                draggable={false}
                className={`flex items-center gap-2 h-9 ${accentColor.text}`}
            >
                <span
                    className={`group/icon relative flex items-center justify-center size-[34px] shrink-0 transition-colors ${
                        isSelected ? accentColor.text : 'text-gray-100'
                    }`}
                >
                    {/* The active tile, faded halfway to the idle colors when the app is not the current one.
                        Icons only: no tile, just a neutral highlight on the current or hovered app. */}
                    <span
                        aria-hidden="true"
                        className={`absolute inset-0 rounded-lg ${iconOnly
                            ? `transition-colors ${isSelected ? 'bg-white/15' : 'group-hover/icon:bg-white/10'}`
                            : `border transition-opacity ${app.color.border} ${app.color.background} ${
                                isSelected ? '' : 'opacity-[0.63] group-hover/icon:opacity-85'
                            }`
                        }`}
                    />
                    <span className={`relative ${iconOnly ? '[&_svg]:size-5' : ''}`}>{app.icon}</span>
                </span>
                <span
                    className={`text-sm font-semibold whitespace-nowrap transition-opacity duration-300 ${
                        isOpen ? 'opacity-100' : 'hidden'
                    }`}
                >
                    {app.label}
                </span>
            </Link>
        </DockTooltip>
    );
};

const SideDock = ({ className = '' }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [preferences, setPreferences] = useState<PreferencesResponse | null>(null);
    const [currentUsername, setCurrentUsername] = useState('');
    const [navOrderIds, setNavOrderIds] = useState<string[] | null>(null);
    const [drag, setDrag] = useState<DragState | null>(null);
    const [preferencesStatus, setPreferencesStatus] = useState<'loading' | 'ready' | 'error'>('loading');
    const [loadAttempt, setLoadAttempt] = useState(0);
    const [savingOrder, setSavingOrder] = useState(false);
    const [orderError, setOrderError] = useState(false);
    const [pendingEnvironmentOrder, setPendingEnvironmentOrder] = useState<{ id: string; order: string[] } | null>(null);
    const { active: environment, refresh: refreshEnvironments, isAppEnabled: isAppOpen, canSet } = useEnvironments();
    const settingsAccess = useSettingsAccess();
    const iconOnly = useDisplaySettings().settings.dockStyle === 'icon';
    const shellTileBorder = iconOnly ? 'border-transparent' : 'border-white/10';
    const copilot = useCopilot();
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const toaster = useToaster();
    const { openAt, openFrom, menu: contextMenu } = useContextMenu('App actions');
    const itemRefs = useRef(new Map<string, HTMLDivElement>());
    // A curated environment owns the dock content and its order. Whoever sets its apps changes that order for everyone;
    // the others, and everyone when it is not curated, keep an order of their own.
    const environmentApps = environment?.apps ?? null;
    const setsApps = canSet('apps');
    const ordersEnvironment = environmentApps !== null && setsApps;
    const canReorder = preferencesStatus === 'ready' && !savingOrder && (ordersEnvironment || Boolean(currentUsername));

    const baseNavItems = useMemo(() => {
        const visibilityMap = getAppVisibilityMap(preferences);
        const enabledMap = getAppEnabledMap(preferences);

        return apps.filter(
            (app) =>
                app.showInSideDock &&
                !app.isBottomItem &&
                !app.isInternal &&
                isAppOpen(app.id) &&
                isAppVisible(app.id, visibilityMap) &&
                isAppEnabled(app.id, enabledMap),
        );
    }, [preferences, isAppOpen]);

    useEffect(() => {
        if (preferencesStatus === 'ready') return preloadInBackground(baseNavItems);
    }, [baseNavItems, preferencesStatus]);

    const orderedItems = useMemo(
        () => orderNavItems(baseNavItems, !ordersEnvironment
            ? navOrderIds ?? environmentApps
            : pendingEnvironmentOrder && pendingEnvironmentOrder.id === environment?.id ? pendingEnvironmentOrder.order : environmentApps),
        [baseNavItems, environmentApps, ordersEnvironment, environment?.id, navOrderIds, pendingEnvironmentOrder],
    );

    // The user's own apps come first, then the native ones (Files, Graph, Sources). Each group is ordered on its own.
    const nativeItems = orderedItems.filter((app) => isNativeApp(app.id));
    const userItems = orderedItems.filter((app) => !isNativeApp(app.id));
    const groupOf = (appId: string) => (isNativeApp(appId) ? nativeItems : userItems);

    // Slots are measured when a drag starts: the dragged app follows the pointer and the others slide aside,
    // without reflowing the list, so the drop target never flickers and a drop anywhere in the dock counts.
    // Only the group of the dragged app moves: nothing crosses the separator.
    const draggedIndex = drag?.active ? groupOf(drag.id).findIndex((item) => item.id === drag.id) : -1;
    const dragOffset = drag && draggedIndex !== -1 ? clampDragOffset(drag.slots, draggedIndex, drag.dy) : 0;
    const dropIndex = drag && draggedIndex !== -1 ? dropTargetIndex(drag.slots, draggedIndex, dragOffset) : -1;

    const bottomApps = apps.filter((app) => app.isBottomItem);
    // Monitoring is an app of its own, although its page is under /settings.
    const isSettingsActive = pathname.startsWith('/settings') && !apps.some((app) => app.to !== '/' && pathname.startsWith(app.to));

    useEffect(() => {
        let isCancelled = false;

        const loadSideDockPreferences = async () => {
            const cookieUsername = Cookies.get('user')?.trim().toLowerCase() ?? '';

            try {
                const preferencesResult = await getPreferences();
                let resolvedUsername = cookieUsername;

                if (!resolvedUsername) {
                    const me = await getMe();
                    resolvedUsername = me.username.trim().toLowerCase();
                }

                if (isCancelled) {
                    return;
                }

                const orderByUser = readNavOrderByUser(preferencesResult);
                setPreferences(preferencesResult);
                setCurrentUsername(resolvedUsername);
                setNavOrderIds(orderByUser[resolvedUsername] ?? null);
                setPreferencesStatus('ready');
            } catch (error) {
                if (isCancelled) {
                    return;
                }

                console.error('Unable to load side dock preferences', error);
                setPreferencesStatus('error');
            }
        };

        void loadSideDockPreferences();

        return () => {
            isCancelled = true;
        };
    }, [loadAttempt]);

    // Apps installed, uninstalled, shown or hidden in Apps update the dock without a reload.
    useEffect(() => {
        const onUpdated = (event: Event) => setPreferences((event as CustomEvent<PreferencesResponse>).detail);
        window.addEventListener(APP_PREFERENCES_UPDATED_EVENT, onUpdated);
        return () => window.removeEventListener(APP_PREFERENCES_UPDATED_EVENT, onUpdated);
    }, []);

    const persistNavOrder = async (nextOrderIds: string[]) => {
        setSavingOrder(true);
        setOrderError(false);
        try {
            if (ordersEnvironment && environment) {
                const hiddenIds = environmentApps.filter((id) => !nextOrderIds.includes(id));
                setPendingEnvironmentOrder({ id: environment.id, order: nextOrderIds });
                await updateEnvironment(environment.id, { apps: [...nextOrderIds, ...hiddenIds] });
                await refreshEnvironments();
            } else {
                setNavOrderIds(nextOrderIds);
                const updatedPreferences = await patchPreferences({
                    // Only one's own order: the server keeps the others'.
                    [SIDE_DOCK_NAV_ORDER_PREF_KEY]: { ...readNavOrderByUser(preferences), [currentUsername]: nextOrderIds },
                }, environment?.id);
                setPreferences(updatedPreferences);
            }
        } catch (error) {
            console.error('Unable to persist side dock order', error);
            if (!ordersEnvironment) {
                setNavOrderIds(navOrderIds);
            }
            setOrderError(true);
        } finally {
            setPendingEnvironmentOrder(null);
            setSavingOrder(false);
        }
    };

    const reorder = (appId: string, targetIndex: number) => {
        const group = groupOf(appId);
        const sourceIndex = group.findIndex((item) => item.id === appId);
        if (sourceIndex === -1 || sourceIndex === targetIndex) return;
        void persistNavOrder(reorderWithin(orderedItems, moveById(group, appId, targetIndex)).map((item) => item.id));
    };

    const dragRef = useRef(drag);
    dragRef.current = drag;
    const groupOfRef = useRef(groupOf);
    groupOfRef.current = groupOf;
    const reorderRef = useRef(reorder);
    reorderRef.current = reorder;
    const preferencesRef = useRef(preferences);
    preferencesRef.current = preferences;

    const dragKey = drag ? `${drag.id}:${drag.pointerId}` : null;
    useEffect(() => {
        if (!dragKey) return;

        const onMove = (event: globalThis.PointerEvent) => {
            const current = dragRef.current;
            if (!current || current.cancelled || event.pointerId !== current.pointerId) return;
            const dy = event.clientY - current.startY;
            if (current.active) {
                setDrag({ ...current, dy });
                return;
            }
            if (Math.abs(dy) < DRAG_THRESHOLD_PX) return;
            const slots = groupOfRef.current(current.id).map((item) => {
                const bounds = itemRefs.current.get(item.id)?.getBoundingClientRect();
                return { top: bounds?.top ?? 0, height: bounds?.height ?? 0 };
            });
            window.getSelection()?.removeAllRanges();
            setDrag({ ...current, active: true, dy, slots });
        };

        const onUp = (event: globalThis.PointerEvent) => {
            const current = dragRef.current;
            if (!current || event.pointerId !== current.pointerId) return;
            setDrag(null);
            if (!current.active && !current.cancelled) return;
            swallowNextClick();
            if (current.cancelled || event.type === 'pointercancel') return;
            const index = groupOfRef.current(current.id).findIndex((item) => item.id === current.id);
            if (index === -1) return;
            reorderRef.current(current.id, dropTargetIndex(current.slots, index, clampDragOffset(current.slots, index, current.dy)));
        };

        const onKeyDown = (event: globalThis.KeyboardEvent) => {
            const current = dragRef.current;
            if (event.key !== 'Escape' || !current?.active) return;
            event.preventDefault();
            event.stopPropagation();
            setDrag({ ...current, active: false, cancelled: true });
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        window.addEventListener('keydown', onKeyDown, true);
        return () => {
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
            window.removeEventListener('keydown', onKeyDown, true);
        };
    }, [dragKey]);

    const handlePointerDown = (event: PointerEvent<HTMLDivElement>, appId: string) => {
        // Touch keeps scrolling the dock; Ctrl-click is a right click on macOS.
        if (!canReorder || event.button !== 0 || event.pointerType === 'touch' || event.ctrlKey || event.metaKey || event.shiftKey) return;
        setDrag({ id: appId, pointerId: event.pointerId, startY: event.clientY, dy: 0, active: false, cancelled: false, slots: [] });
    };

    const setDockVisibility = async (app: AppDefinition, visible: boolean) => {
        try {
            const next = await patchPreferences({
                [APP_VISIBILITY_PREF_KEY]: { ...getAppVisibilityMap(preferencesRef.current), [app.id]: visible },
            }, environment?.id);
            preferencesRef.current = next;
            setPreferences(next);
            announceAppPreferences(next, environment?.id);
            if (visible) {
                toaster.success(`${app.label} is shown in the dock`);
            } else {
                toaster.success(`${app.label} is hidden from the dock`, {
                    description: 'Show it again from Apps.',
                    action: { label: 'Undo', onClick: () => void setDockVisibility(app, true) },
                });
            }
        } catch (error) {
            toaster.error(`${app.label} could not be updated`, { description: error instanceof Error ? error.message : undefined });
        }
    };

    const openRecent = (app: AppDefinition, fileId: string) => {
        requestDockOpen(app.id, fileId);
        if (appIdAt(pathname) !== app.id) navigate(app.to);
    };

    const menuFor = (app: AppDefinition): ContextMenuItems => {
        const settingsKey = getAppSettingsSectionKey(app.id, settingsAccess);
        const recent = readDockRecents(environment?.id, app.id);
        return [
            { type: 'label', label: app.label },
            { label: 'Open', icon: <HiOutlinePlay />, onSelect: () => navigate(app.to) },
            recent.length > 0 && { type: 'separator' },
            recent.length > 0 && { type: 'label', label: 'Recent' },
            ...recent.map((file) => ({
                id: `recent:${file.id}`,
                label: file.name,
                icon: <HiOutlineDocument style={file.color ? { color: file.color } : undefined} />,
                onSelect: () => openRecent(app, file.id),
            })),
            { type: 'separator' },
            Boolean(settingsKey) && {
                label: 'Settings',
                icon: <HiOutlineAdjustmentsHorizontal />,
                onSelect: () => navigate(`/settings/${settingsKey}`),
            },
            setsApps && !isNativeApp(app.id) && {
                label: 'Hide from dock',
                icon: <HiOutlineEyeSlash />,
                disabled: !preferences,
                onSelect: () => void setDockVisibility(app, false),
            },
        ];
    };

    const handleItemKeyDown = (event: KeyboardEvent<HTMLDivElement>, app: AppDefinition, index: number) => {
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            openFrom(event.currentTarget, menuFor(app), true, 'end');
            return;
        }
        // Alt+↑ / Alt+↓ move the focused app, the keyboard counterpart of dragging it.
        if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') || !canReorder) return;
        event.preventDefault();
        const target = index + (event.key === 'ArrowUp' ? -1 : 1);
        if (target < 0 || target >= groupOf(app.id).length) return;
        reorder(app.id, target);
        requestAnimationFrame(() => itemRefs.current.get(app.id)?.querySelector<HTMLElement>('a')?.focus());
    };

    return (
        <div
            data-app-chrome="dock"
            className={`bg-black/30 backdrop-blur-lg border-r border-white/10 transition-all duration-300 ease-in-out z-50 flex flex-col select-none ${
                isOpen ? 'w-48' : 'w-12 overflow-x-hidden'
            } px-1.5 ${className}`}
        >
            {/* Toggle Button */}
            <button
                onClick={() => setIsOpen(!isOpen)}
                className={`flex items-center justify-start ${ isOpen ? 'pl-5' : 'pl-2.5' } transition-all py-1.5 ${isOpen ? '' : 'rounded-lg'} border-b border-white/10 hover:bg-white/5 text-white hover:${accentColor.text}`}
            >
                <div className='flex flex-row items-center gap-2'>
                    <Polarstar size={16} color="white" thickness={1} aria-label="Polarstar Logo" className="z-50" />
                    <span className={`text-base font-bold flex flex-row items-center ${ isOpen ? 'opacity-100' : 'opacity-0 w-0' } transition-all whitespace-nowrap`}>Polarstar</span>
                </div>
            </button>

            {/* Separator */}
            <div className='border-t border-white/10 my-2'></div>

            <div className='flex flex-col gap-1'>
                <ShellLink to="/desktop" label="Desktop" icon={<HiOutlineComputerDesktop />} isActive={pathname === '/desktop'} isOpen={isOpen} />
                {/* Search is hidden for now. */}
                <div hidden>
                <DockTooltip label="Search" isOpen={isOpen}>
                    <div className="flex items-center gap-2 h-9 text-white text-lg cursor-pointer">
                        <span className="flex items-center justify-center size-[34px] shrink-0 rounded-lg border border-white/10 hover:bg-white/10"><FaMagnifyingGlass className='text-white text-lg w-4 h-4' /></span>
                        <span
                            className={`text-sm font-semibold whitespace-nowrap transition-opacity duration-300 ${
                                isOpen ? 'opacity-100' : 'hidden'
                            }`}
                        >Search <ShortcutKey className="mx-2">Ctrl+Space</ShortcutKey></span>
                    </div>
                </DockTooltip>
                </div>
                {isAppOpen('copilot') && <DockTooltip label="Copilot" isOpen={isOpen}>
                    <button
                        type="button"
                        onClick={copilot.toggle}
                        aria-label="Copilot"
                        aria-pressed={copilot.open}
                        className="group flex w-full items-center gap-2 h-9 text-white text-lg cursor-pointer">
                        <span className={`flex items-center justify-center size-[34px] shrink-0 rounded-lg border ${shellTileBorder} hover:bg-white/10 group-aria-pressed:border-violet-300/40 group-aria-pressed:bg-violet-500/20`}><HiOutlineSparkles className='text-white w-5 h-5' /></span>
                        <span
                            className={`text-sm font-semibold whitespace-nowrap transition-opacity duration-300 ${
                                isOpen ? 'opacity-100' : 'hidden'
                            }`}
                        >Copilot <ShortcutKey className="mx-2">{COPILOT_SHORTCUT_LABEL}</ShortcutKey></span>
                    </button>
                </DockTooltip>}
            </div>

            {/* Separator */}
            <div className='border-t border-white/10 my-2'></div>

            {/* Navigation Items */}
            <ScrollArea
                label="Application dock"
                hideScrollbar
                className={`flex-1 ${isOpen ? 'w-full' : 'w-[34px]'}`}
                contentClassName={`overflow-x-hidden transition-all ${isOpen ? 'w-full' : 'w-[34px]'}`}
            >
                {preferencesStatus === 'error' && (
                    <button
                        type="button"
                        className="w-full text-xs text-red-300"
                        title="Unable to load applications. Retry"
                        onClick={() => {
                            setPreferencesStatus('loading');
                            setLoadAttempt((attempt) => attempt + 1);
                        }}
                    >
                        {isOpen ? 'Retry loading apps' : '!'}
                    </button>
                )}
                {orderError && (
                    <div role="alert" className="text-xs text-red-300" title="Unable to save dock order">
                        {isOpen ? 'Unable to save dock order' : '!'}
                    </div>
                )}
                <nav
                    aria-label="Applications"
                    aria-busy={preferencesStatus === 'loading'}
                    className={`flex flex-col flex-1 overflow-x-hidden transition-all ${isOpen ? 'w-full' : 'w-[34px]'} ${draggedIndex !== -1 ? 'cursor-grabbing [&_*]:cursor-grabbing' : ''}`}
                >
                    {preferencesStatus === 'ready' && [userItems, nativeItems].map((group, groupIndex) => <Fragment key={groupIndex}>
                        {groupIndex > 0 && nativeItems.length > 0 && userItems.length > 0 && (
                            <div role="separator" className="mb-2 mt-1.5 border-t border-white/10" />
                        )}
                        {group.map((app, index) => {
                            const isMoving = draggedIndex !== -1 && drag !== null && group === groupOf(drag.id);
                            const isDragged = isMoving && index === draggedIndex;
                            const offset = isDragged
                                ? dragOffset
                                : isMoving ? slideOffset(drag.slots, index, draggedIndex, dropIndex) : 0;
                            return (
                                <div
                                    key={app.id}
                                    ref={(element) => {
                                        if (element) itemRefs.current.set(app.id, element);
                                        else itemRefs.current.delete(app.id);
                                    }}
                                    className={`relative mb-0.5 rounded-lg ${
                                        isDragged
                                            ? 'z-10 shadow-lg shadow-black/60'
                                            : isMoving ? 'transition-transform duration-150 ease-out' : ''
                                    }`}
                                    style={offset ? { transform: `translateY(${offset}px)` } : undefined}
                                    onPointerDown={(event) => handlePointerDown(event, app.id)}
                                    onDragStart={(event) => event.preventDefault()}
                                    onContextMenu={(event) => {
                                        if (!drag?.active) openAt(event, menuFor(app));
                                    }}
                                    onKeyDown={(event) => handleItemKeyDown(event, app, index)}
                                >
                                    <AppLink app={app} isOpen={isOpen} tooltipDisabled={draggedIndex !== -1} />
                                </div>
                            );
                        })}
                    </Fragment>)}
                </nav>
                {contextMenu}
            </ScrollArea>

            {/* Bottom Items */}
            <div className='py-1 border-t border-gray-600/50' style={{
                boxShadow: 'inset 0 10px 10px -10px rgba(0, 0, 0, 0.8)'
            }}>
                <DockProfile isOpen={isOpen} />
                <div className="flex flex-col gap-1">
                    {bottomApps.map((app) => (
                        <ShellLink key={app.id} to={app.to} label={app.label} icon={app.icon} isActive={pathname === app.to} isOpen={isOpen} />
                    ))}
                    <ShellLink to="/settings" label="Settings" icon={<HiOutlineCog6Tooth />} isActive={isSettingsActive} isOpen={isOpen} />
                </div>
            </div>
        </div>
    );
};

export default SideDock;