import { FormEvent, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
	createFeed,
	deleteFeed,
	fetchFeeds,
	updateFeed,
	Feed
} from '../../api/feeds';
import IconButton from '../../ui/IconButton';
import Button from '../../ui/Button';
import AppToolbar from '../../ui/AppToolbar';
import SearchBar from '../../ui/SearchBar';
import { FaArrowRotateLeft } from 'react-icons/fa6';
import { FaCrosshairs, FaList, FaPlus, FaSlidersH, FaTh, FaVideo } from 'react-icons/fa';
import { HiChevronRight, HiOutlineComputerDesktop } from 'react-icons/hi2';
import { useAppHeader } from '../../components/Header/appHeader';
import type { FilePickerProps } from '../../ui/FilePicker';
import Toggle from '../../ui/Toggle';
import { useToaster } from '../../ui/toaster-context';
import Skeleton from '../../ui/Skeleton';
import { DEFAULT_DETECTION_CLASSES, type DetectionSettings } from './detection';
import { checkModels, downloadModel, formatModelSize, getModelStatuses, MODELS, removeDetectionModel, subscribeModelStatuses } from './detectionModels';
import { DetectionClassPicker, DetectionModelPicker } from './DetectionPickers';
import { cameraItems, isLocalCameraId, WEBCAM_ID } from './cameras';
import FeedPlayer from './FeedPlayer';
import { environmentStorage } from '../../core/environments/storage';

// TensorFlow and the detection model only load once the webcam is opened.
const CameraView = lazy(() => import('./CameraView'));

const SELECTED_FEEDS_STORAGE_KEY = 'polarstar.feeds.selectedFeedIds.v1';
const PLAYER_CONTROLS_STORAGE_KEY = 'polarstar.feeds.playerControlsEnabled.v1';
const CameraFallback = () => (
	<div className="flex h-full min-h-0 w-full items-center justify-center bg-black">
		<p className="text-xs text-slate-400">Loading camera…</p>
	</div>
);

const FeedsPage = () => {
	const [searchParams, setSearchParams] = useSearchParams();
	const [feeds, setFeeds] = useState<Feed[]>([]);
	const [selectedFeedIds, setSelectedFeedIds] = useState<string[]>(() => {
		if (typeof window === 'undefined') {
			return [];
		}

		try {
			const raw = environmentStorage.getItem(SELECTED_FEEDS_STORAGE_KEY);
			if (!raw) {
				return [];
			}
			const parsed = JSON.parse(raw) as string[];
			return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
		} catch {
			return [];
		}
	});
	const [editingFeedId, setEditingFeedId] = useState<string | null>(null);
	const [isListVisible, setIsListVisible] = useState(true);
	const [isAppendVisible, setIsAppendVisible] = useState(false);
	const [isGridMode, setIsGridMode] = useState(false);
	const [arePlayerControlsVisible, setArePlayerControlsVisible] = useState<boolean>(() => {
		if (typeof window === 'undefined') {
			return true;
		}

		const raw = window.localStorage.getItem(PLAYER_CONTROLS_STORAGE_KEY);
		if (raw === null) {
			return true;
		}

		return raw === '1';
	});
	const [contextMenu, setContextMenu] = useState<{ feedId: string; x: number; y: number } | null>(null);
	const [collapsedTypes, setCollapsedTypes] = useState<Record<string, boolean>>({});
	const [query, setQuery] = useState('');
	const [localCameras, setLocalCameras] = useState<MediaDeviceInfo[]>([]);
	const [isScanningCameras, setIsScanningCameras] = useState(false);
	const [cameraAccessGranted, setCameraAccessGranted] = useState(false);
	const [cameraDiscoveryError, setCameraDiscoveryError] = useState('');
	const [cameraDiscoveryComplete, setCameraDiscoveryComplete] = useState(false);
	const cameraDiscoveryRequest = useRef(0);
	const [isDetectionPanelOpen, setIsDetectionPanelOpen] = useState(false);
	const [detectionSourceId, setDetectionSourceId] = useState('');
	const [detectionBySource, setDetectionBySource] = useState<Record<string, boolean>>({});
	const [detection, setDetection] = useState<DetectionSettings>({
		model: 'lite_mobilenet_v2', threshold: 0.55, classes: [...DEFAULT_DETECTION_CLASSES]
	});
	const modelStatuses = useSyncExternalStore(subscribeModelStatuses, getModelStatuses);
	const modelStatus = modelStatuses[detection.model];
	useEffect(() => {
		if (isDetectionPanelOpen) void checkModels().catch((error: unknown) => console.error('Unable to check detection models:', error));
	}, [isDetectionPanelOpen]);

	const [formName, setFormName] = useState('');
	const [formM3uUrl, setFormM3uUrl] = useState('');
	const [formType, setFormType] = useState<'tv' | 'cctv' | 'feed'>('feed');
	const [formCountry, setFormCountry] = useState('');
	const [formCategory, setFormCategory] = useState('');

	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const toaster = useToaster();
	const [errorMessage, setErrorMessage] = useState('');

	const selectedFeeds = useMemo(() => {
		if (!selectedFeedIds.length) {
			return [] as Feed[];
		}
		const byId = new Map(feeds.map((item) => [item.id, item]));
		return selectedFeedIds.map((id) => byId.get(id)).filter(Boolean) as Feed[];
	}, [feeds, selectedFeedIds]);

	const localCameraItems = useMemo(() => cameraItems(localCameras), [localCameras]);
	const selectedLocalCameras = useMemo(
		() => selectedFeedIds.filter(isLocalCameraId).map((id) => localCameraItems.find((camera) => camera.id === id))
			.filter((camera): camera is (typeof localCameraItems)[number] => !!camera),
		[selectedFeedIds, localCameraItems]
	);
	const selectedSourceCount = selectedFeeds.length + selectedLocalCameras.length;
	const primarySourceId = selectedFeedIds.find((id) =>
		selectedLocalCameras.some((camera) => camera.id === id) || selectedFeeds.some((feed) => feed.id === id)
	);
	const selectedFeed = selectedFeeds.find((feed) => feed.id === primarySourceId);
	const isWebcamPrimary = selectedLocalCameras.some((camera) => camera.id === primarySourceId);
	// The saved sources (or the first feed) open once listed: until then, nothing asks to select one.
	const isSourcePending = isLoading || (selectedFeedIds.some(isLocalCameraId) && !cameraDiscoveryComplete && !cameraDiscoveryError);
	const isMultiplexActive = isGridMode || selectedSourceCount > 1;
	const detectionSources = [
		...selectedLocalCameras.map(({ id, name }) => ({ id, name })),
		...selectedFeeds.map(({ id, name }) => ({ id, name }))
	];
	const activeDetectionSource = detectionSources.find((source) => source.id === detectionSourceId) ?? detectionSources[0];
	const isDetectionEnabled = (id: string) => detectionBySource[id] ?? isLocalCameraId(id);

	const refreshLocalCameras = useCallback(async () => {
		const request = ++cameraDiscoveryRequest.current;
		if (!navigator.mediaDevices?.enumerateDevices) {
			setCameraDiscoveryError('Camera discovery is not supported by this browser.');
			return;
		}
		try {
			const devices = await navigator.mediaDevices.enumerateDevices();
			if (request !== cameraDiscoveryRequest.current) return;
			const cameras = devices.filter((device) => device.kind === 'videoinput');
			setLocalCameras(cameras);
			setCameraDiscoveryComplete(true);
			if (!cameras.length) {
				setSelectedFeedIds((previous) => previous.filter((id) => !isLocalCameraId(id)));
			} else if (cameras.every((camera) => camera.deviceId)) {
				const available = new Set(cameraItems(cameras).map((camera) => camera.id));
				setSelectedFeedIds((previous) => previous.filter((id) => !isLocalCameraId(id) || available.has(id)));
			}
			setCameraDiscoveryError('');
		} catch (error) {
			if (request !== cameraDiscoveryRequest.current) return;
			setCameraDiscoveryError(error instanceof Error ? error.message : 'Unable to list local cameras.');
		}
	}, []);

	const discoverLocalCameras = useCallback(async () => {
		if (!navigator.mediaDevices?.getUserMedia) {
			setCameraDiscoveryError('Camera access is not supported by this browser.');
			return;
		}
		setIsScanningCameras(true);
		setCameraDiscoveryError('');
		try {
			const permissionStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
			permissionStream.getTracks().forEach((track) => track.stop());
			setCameraAccessGranted(true);
			await refreshLocalCameras();
		} catch (error) {
			if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError')) {
				setCameraAccessGranted(false);
			}
			if (error instanceof DOMException && error.name === 'NotFoundError') {
				cameraDiscoveryRequest.current++;
				setLocalCameras([]);
				setCameraDiscoveryComplete(true);
				setSelectedFeedIds((previous) => previous.filter((id) => !isLocalCameraId(id)));
			}
			setCameraDiscoveryError(error instanceof DOMException && error.name === 'NotFoundError'
				? 'No camera found on your device.'
				: error instanceof Error ? error.message : 'Unable to access local cameras.');
		} finally {
			setIsScanningCameras(false);
		}
	}, [refreshLocalCameras]);

	useEffect(() => {
		if (!navigator.permissions?.query) return;
		let cancelled = false;
		let permission: PermissionStatus | undefined;
		const updatePermission = () => {
			if (!permission) return;
			setCameraAccessGranted(permission.state === 'granted');
			void refreshLocalCameras();
		};
		void navigator.permissions.query({ name: 'camera' as PermissionName }).then((result) => {
			if (cancelled) return;
			permission = result;
			updatePermission();
			permission.addEventListener('change', updatePermission);
		}).catch((error: unknown) => {
			console.warn('Unable to query camera permissions:', error);
		});
		return () => {
			cancelled = true;
			permission?.removeEventListener('change', updatePermission);
		};
	}, [refreshLocalCameras]);

	const resetForm = () => {
		setEditingFeedId(null);
		setFormName('');
		setFormM3uUrl('');
		setFormType('feed');
		setFormCountry('');
		setFormCategory('');
	};

	const closeContextMenu = () => {
		setContextMenu(null);
	};

	const loadFeeds = async () => {
		setIsLoading(true);
		setErrorMessage('');
		try {
			const items = await fetchFeeds();
			setFeeds(items);

			if (!items.length) {
				setSelectedFeedIds((previous) => previous.filter(isLocalCameraId));
			} else {
				setSelectedFeedIds((previous) => {
					const next = previous.filter((id) => isLocalCameraId(id) || items.some((item) => item.id === id));
					if (next.length) {
						return next;
					}
					return [items[0].id];
				});
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unable to load webcam feeds.';
			setErrorMessage(message);
		} finally {
			setIsLoading(false);
		}
	};

	useEffect(() => {
		loadFeeds();
	}, []);

	useEffect(() => {
		const request = cameraDiscoveryRequest;
		void refreshLocalCameras();
		if (!navigator.mediaDevices) return;
		const onDeviceChange = () => { void refreshLocalCameras(); };
		navigator.mediaDevices.addEventListener?.('devicechange', onDeviceChange);
		return () => {
			request.current++;
			navigator.mediaDevices.removeEventListener?.('devicechange', onDeviceChange);
		};
	}, [refreshLocalCameras]);

	// /cam (the former Camera app) lands here with ?source=webcam.
	useEffect(() => {
		if (searchParams.get('source') !== 'webcam') {
			return;
		}
		if (!cameraDiscoveryComplete && !cameraDiscoveryError) return;
		if (localCameraItems.length) setSelectedFeedIds((previous) => [WEBCAM_ID, ...previous.filter((id) => id !== WEBCAM_ID)]);
		else setCameraDiscoveryError((previous) => previous || 'No camera is visible to the browser. Allow access to try again.');
		const next = new URLSearchParams(searchParams);
		next.delete('source');
		setSearchParams(next, { replace: true });
	}, [searchParams, setSearchParams, cameraDiscoveryComplete, cameraDiscoveryError, localCameraItems]);

	useEffect(() => {
		if (typeof window === 'undefined') {
			return;
		}
		environmentStorage.setItem(SELECTED_FEEDS_STORAGE_KEY, JSON.stringify(selectedFeedIds));
	}, [selectedFeedIds]);

	useEffect(() => {
		if (typeof window === 'undefined') {
			return;
		}
		window.localStorage.setItem(PLAYER_CONTROLS_STORAGE_KEY, arePlayerControlsVisible ? '1' : '0');
	}, [arePlayerControlsVisible]);

	useEffect(() => {
		if (!contextMenu) {
			return;
		}

		const onWindowClick = () => {
			setContextMenu(null);
		};

		const onEscape = (event: KeyboardEvent) => {
			if (event.key === 'Escape') {
				setContextMenu(null);
			}
		};

		window.addEventListener('click', onWindowClick);
		window.addEventListener('keydown', onEscape);

		return () => {
			window.removeEventListener('click', onWindowClick);
			window.removeEventListener('keydown', onEscape);
		};
	}, [contextMenu]);

	const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const name = formName.trim();
		const m3uUrl = formM3uUrl.trim();
		const type = formType;
		const country = formCountry.trim();
		const category = formCategory.trim();

		if (!name || !m3uUrl) {
			toaster.error('Name and M3U URL are required.');
			return;
		}

		setIsSaving(true);
		setErrorMessage('');
		try {
			if (editingFeedId) {
				const updated = await updateFeed(editingFeedId, {
					name,
					m3uUrl,
					type,
					country: country || null,
					category: category || null
				});
				setFeeds((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
				setSelectedFeedIds([updated.id]);
			} else {
				const created = await createFeed({
					name,
					m3uUrl,
					type,
					country: country || null,
					category: category || null
				});
				setFeeds((prev) => [created, ...prev]);
				setSelectedFeedIds([created.id]);
			}
			resetForm();
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unable to save feed.';
			toaster.error(message);
		} finally {
			setIsSaving(false);
		}
	};

	const startEdit = (feed: Feed) => {
		setEditingFeedId(feed.id);
		setFormName(feed.name);
		setFormM3uUrl(feed.m3uUrl);
		setFormType(feed.type || 'feed');
		setFormCountry(feed.country || '');
		setFormCategory(feed.category || '');
		setIsListVisible(true);
		setIsAppendVisible(true);
		setErrorMessage('');
	};

	const onDelete = async (feed: Feed) => {
		if (!window.confirm(`Delete feed "${feed.name}"?`)) {
			return;
		}

		setIsSaving(true);
		setErrorMessage('');
		try {
			await deleteFeed(feed.id);
			const nextFeeds = feeds.filter((item) => item.id !== feed.id);
			setFeeds(nextFeeds);
			setSelectedFeedIds((previous) => {
				const next = previous.filter((id) => id !== feed.id);
				if (next.length) {
					return next;
				}
				return nextFeeds[0]?.id ? [nextFeeds[0].id] : [];
			});

			if (editingFeedId === feed.id) {
				resetForm();
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Unable to delete webcam feed.';
			toaster.error(message);
		} finally {
			setIsSaving(false);
		}
	};

	const toggleList = () => {
		setIsListVisible((prev) => {
			const next = !prev;
			if (!next) {
				setContextMenu(null);
			}
			return next;
		});
	};

	const toggleAppend = () => {
		setIsListVisible(true);
		setIsAppendVisible((prev) => {
			const next = !prev;
			if (!next && !editingFeedId) {
				resetForm();
			}
			return next;
		});
	};

	const openFeedContextMenu = (event: React.MouseEvent<HTMLDivElement>, feedId: string) => {
		event.preventDefault();
		event.stopPropagation();
		setContextMenu({
			feedId,
			x: event.clientX,
			y: event.clientY
		});
	};

	const selectFeed = useCallback((feedId: string, additive: boolean) => {
		setSelectedFeedIds((previous) => {
			if (additive) {
				if (previous.includes(feedId)) {
					return previous.filter((id) => id !== feedId);
				}
				return [feedId, ...previous];
			}
			return [feedId];
		});
	}, []);

	const picker = useMemo((): FilePickerProps => ({
		label: 'Feeds',
		placeholder: 'Open feed',
		multiple: true,
		recentKey: 'polarstar.feeds.recentFeedIds.v1',
		sections: [
			{ id: 'local', label: 'Local', icon: <FaVideo /> },
			{ id: 'tv', label: 'TV', icon: <FaVideo /> },
			{ id: 'cctv', label: 'CCTV', icon: <FaVideo /> },
			{ id: 'feed', label: 'Feeds', icon: <FaVideo /> }
		],
		items: [
			...localCameraItems.map((camera) => ({
				id: camera.id, name: camera.name, section: 'local', icon: <FaVideo />, color: '#22d3ee',
				detail: camera.id === WEBCAM_ID ? 'Default local camera' : 'Local video device',
			})),
			...feeds.map((feed) => ({
				id: feed.id, name: feed.name, section: feed.type || 'feed', icon: <FaVideo />, color: '#22d3ee',
				detail: [feed.type, feed.country, feed.category].filter(Boolean).join(' · ')
			}))
		],
		selected: selectedFeedIds,
		loading: isLoading,
		onSelect: (id, { additive }) => selectFeed(id, additive),
		actions: [{ label: 'New feed', icon: <FaPlus />, onSelect: () => {
			resetForm();
			setIsListVisible(true);
			setIsAppendVisible(true);
			setErrorMessage('');
		} }]
	}), [feeds, localCameraItems, selectedFeedIds, isLoading, selectFeed]);
	useAppHeader(useMemo(() => ({ picker }), [picker]));

	const selectedContextFeed = useMemo(
		() => feeds.find((item) => item.id === contextMenu?.feedId) ?? null,
		[feeds, contextMenu]
	);

	const multiplexGrid = useMemo(() => {
		const count = selectedSourceCount;
		if (!count) {
			return { columns: 1, rows: 1 };
		}

		if (count === 2) {
			return { columns: 1, rows: 2 };
		}

		const columns = Math.ceil(Math.sqrt(count));
		const rows = Math.ceil(count / columns);

		return { columns, rows };
	}, [selectedSourceCount]);

	const searchTerm = query.trim().toLocaleLowerCase();
	const visibleLocalCameras = localCameraItems.filter((camera) =>
		!searchTerm || `${camera.name} local camera webcam usb builtin built-in`.toLocaleLowerCase().includes(searchTerm)
	);
	const showWebcam = visibleLocalCameras.length > 0;
	const groupedFeedsByType = useMemo(() => {
		const groups = new Map<string, Feed[]>();

		for (const feed of feeds) {
			if (searchTerm && ![feed.name, feed.type, feed.country, feed.category]
				.some((value) => value?.toLocaleLowerCase().includes(searchTerm))) {
				continue;
			}
			const rawType = `${feed.type || 'feed'}`.trim().toLowerCase();
			const typeKey = rawType || 'feed';
			const existing = groups.get(typeKey);
			if (existing) {
				existing.push(feed);
			} else {
				groups.set(typeKey, [feed]);
			}
		}

		const preferredOrder = ['tv', 'cctv', 'feed'];
		const sortedEntries = [...groups.entries()].sort(([a], [b]) => {
			const aIndex = preferredOrder.indexOf(a);
			const bIndex = preferredOrder.indexOf(b);

			if (aIndex !== -1 || bIndex !== -1) {
				if (aIndex === -1) {
					return 1;
				}
				if (bIndex === -1) {
					return -1;
				}
				return aIndex - bIndex;
			}

			return a.localeCompare(b);
		});

		return sortedEntries;
	}, [feeds, searchTerm]);

	const renderTags = (feed: Feed) => {
		const tags = [feed.type, feed.country, feed.category]
			.filter((value): value is string => Boolean(value && value.trim()))
			.map((value) => value.trim());

		if (!tags.length) {
			return null;
		}

		return (
			<div className="flex flex-wrap gap-1.5">
				{tags.map((tag, index) => (
					<span
						key={`${feed.id}-${tag}-${index}`}
						className="text-[10px] font-semibold uppercase tracking-wide text-gray-500"
					>
						{tag}
					</span>
				))}
			</div>
		);
	};

	const toggleTypeCollapse = (type: string) => {
		setCollapsedTypes((previous) => ({
			...previous,
			[type]: !previous[type]
		}));
	};

	return (
		<div className="relative h-full w-full overflow-hidden text-white">
            <div className="absolute inset-0">
                <div className="absolute -left-28 -top-36 h-96 w-96 rounded-full bg-cyan-500/10 blur-3xl" />
                <div className="absolute right-0 top-16 h-72 w-72 rounded-full bg-emerald-500/10 blur-3xl" />
                <div className="absolute bottom-0 left-1/3 h-80 w-80 rounded-full bg-amber-500/10 blur-3xl" />
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.06),_transparent_45%)]" />
                <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-black/15 to-black/60" />
            </div>
			<div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/25 to-black/60" />

			<div className="relative z-10 flex h-full flex-col px-3 py-2">
				<AppToolbar title="Feeds" className="-mx-3 mb-4 pt-1.5">
					<SearchBar label="Search feeds" className="min-w-[200px] flex-1" placeholder="Search name, type, country, category..."
						value={query} onChange={(event) => {
							setQuery(event.target.value);
							if (event.target.value) setIsListVisible(true);
						}} />
                    <div className='flex flex-row gap-2'>
                        <IconButton
                            icon={<FaPlus />}
							onClick={toggleAppend}
							active={isAppendVisible}
							aria-label="Toggle append feed form"
							aria-pressed={isAppendVisible}
							title="Add feed"
							activeClassName='border-emerald-200/30 bg-emerald-500/20'
							inactiveClassName='border-gray-200/20 bg-gray-500/20'
                        />
                        <IconButton
                            icon={<FaList />}
							onClick={toggleList}
							active={isListVisible}
							aria-label="Toggle feed list"
							aria-pressed={isListVisible}
							title="Toggle feed list"
							activeClassName='border-cyan-200/30 bg-cyan-500/20'
							inactiveClassName='border-gray-200/20 bg-gray-500/20'
                        />
                    </div>

					<div className='flex flex-row gap-2'>
						<IconButton
							icon={<FaTh />}
							onClick={() => setIsGridMode((prev) => !prev)}
							aria-label="Toggle multiplex grid mode"
							active={isGridMode}
							aria-pressed={isGridMode}
							title="Toggle multiplex grid mode"
							activeClassName='border-indigo-200/30 bg-indigo-500/20'
							inactiveClassName='border-gray-200/20 bg-gray-500/20'
						/>
						<IconButton
							icon={<FaSlidersH />}
							onClick={() => setArePlayerControlsVisible((prev) => !prev)}
							aria-label="Toggle global player controls"
							active={arePlayerControlsVisible}
							aria-pressed={arePlayerControlsVisible}
							title="Toggle player controls"
							activeClassName='border-violet-200/30 bg-violet-500/20'
							inactiveClassName='border-gray-200/20 bg-gray-500/20'
						/>
						<IconButton
							icon={<FaCrosshairs />}
							onClick={() => setIsDetectionPanelOpen((previous) => !previous)}
							aria-label="Toggle detection settings"
							aria-pressed={isDetectionPanelOpen}
							aria-controls="feed-detection-panel"
							title="Detection settings"
							active={isDetectionPanelOpen}
							activeClassName='border-emerald-200/30 bg-emerald-500/20'
							inactiveClassName='border-gray-200/20 bg-gray-500/20'
						/>
						<IconButton
							icon={<FaArrowRotateLeft />}
							onClick={loadFeeds}
							disabled={isLoading || isSaving}
							aria-label="Refresh feeds"
							title="Refresh feeds"
							active={!isLoading}
							activeClassName='border-gray-200/20 bg-gray-500/30'
							inactiveClassName='border-gray-200/50 bg-gray-500/10'
						/>
					</div>
				</AppToolbar>

				{errorMessage ? (
					<div className="mb-3 rounded-lg border border-red-400/40 bg-red-500/10 px-3 py-2 text-sm text-red-100">
						{errorMessage}
					</div>
				) : null}

				<div className={`grid min-h-0 flex-1 gap-4 ${isListVisible && isDetectionPanelOpen ? 'lg:grid-cols-[minmax(220px,360px)_minmax(0,1fr)_minmax(220px,280px)]' : isListVisible ? 'lg:grid-cols-[360px_minmax(0,1fr)]' : isDetectionPanelOpen ? 'lg:grid-cols-[minmax(0,1fr)_280px]' : 'lg:grid-cols-1'}`}>
					{isListVisible ? <div className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-black/30 p-3">
						<h2 className="mb-2 text-sm font-semibold text-slate-200">Feed List</h2>

						<div className="mb-3 min-h-0 flex-1 space-y-2 overflow-y-auto pr-1">
							{isLoading ? (
								<p className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300">Loading feeds...</p>
							) : null}

							{!isLoading && !feeds.length && !searchTerm ? (
								<p className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300">No remote feeds yet. Add one with +.</p>
							) : null}
							{!isLoading && searchTerm && !showWebcam && !groupedFeedsByType.length ? (
								<p className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-300">No feeds match your search.</p>
							) : null}

							{(!searchTerm || showWebcam) ? <div className="rounded-lg border border-white/10 bg-white/5">
								<button
									type="button"
									onClick={() => toggleTypeCollapse('local')}
									aria-expanded={!collapsedTypes.local || !!searchTerm}
									className="flex w-full items-center justify-between px-3 py-2 text-left"
								>
									<span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-200">
										<HiChevronRight aria-hidden="true" className={`h-3.5 w-3.5 transition-transform ${!collapsedTypes.local || searchTerm ? 'rotate-90' : ''}`} />
										<HiOutlineComputerDesktop aria-hidden="true" className="h-4 w-4" /> local
									</span>
									<span className="text-[11px] text-slate-300">{localCameraItems.length}</span>
								</button>
								{!collapsedTypes.local || searchTerm ? (
									<div className="space-y-2 px-2 pb-2">
										{visibleLocalCameras.map((camera) => {
											const isSelected = selectedFeedIds.includes(camera.id);
											return <div key={camera.id}
												className={`rounded-lg border px-3 py-2 transition ${isSelected ? 'border-white/50 bg-white/10' : 'border-white/10 bg-black/20 hover:bg-white/10'}`}>
												<button type="button" onClick={(event) => selectFeed(camera.id, event.shiftKey || isGridMode)}
													className="flex w-full flex-row items-center justify-between gap-2 text-left">
													<p className="truncate text-sm font-medium text-white">{camera.name}</p>
													<span className="shrink-0 text-[10px] font-semibold uppercase tracking-wide text-gray-500">
														{camera.id === WEBCAM_ID ? 'default' : 'camera'}
													</span>
												</button>
											</div>;
										})}
										{!cameraAccessGranted && <Button variant="primary" className="w-full" onClick={() => void discoverLocalCameras()} loading={isScanningCameras}>
											Allow access
										</Button>}
										{cameraDiscoveryError && <p role="alert" className="text-xs text-rose-300">{cameraDiscoveryError}</p>}
										{cameraDiscoveryComplete && !localCameras.length && !cameraDiscoveryError && <p className="text-xs text-slate-400">No cameras are visible to the browser.</p>}
									</div>
								) : null}
							</div> : null}

							{!isLoading &&
								groupedFeedsByType.map(([type, typeFeeds]) => {
									const isCollapsed = Boolean(collapsedTypes[type]);
									return (
										<div key={type} className="rounded-lg border border-white/10 bg-white/5">
											<button
												type="button"
												onClick={() => toggleTypeCollapse(type)}
												aria-expanded={!isCollapsed || !!searchTerm}
												className="flex w-full items-center justify-between px-3 py-2 text-left"
											>
												<span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-200">
													<HiChevronRight aria-hidden="true" className={`h-3.5 w-3.5 transition-transform ${!isCollapsed || searchTerm ? 'rotate-90' : ''}`} />
													{type}
												</span>
												<span className="text-[11px] text-slate-300">{typeFeeds.length}</span>
											</button>

											{!isCollapsed || searchTerm ? (
												<div className="space-y-2 px-2 pb-2">
													{typeFeeds.map((feed) => {
														const isSelected = selectedFeedIds.includes(feed.id);
														return (
															<div
																key={feed.id}
																onContextMenu={(event) => openFeedContextMenu(event, feed.id)}
																className={`rounded-lg border px-3 py-2 transition ${
																	isSelected
																		? 'border-white/50 bg-white/10'
																		: 'border-white/10 bg-black/20 hover:bg-white/10'
																}`}
															>
																<button
																	type="button"
																	onClick={(event) => selectFeed(feed.id, event.shiftKey || isGridMode)}
																	className="w-full text-left flex flex-row items-center justify-between"
																>
																	<p className="text-sm font-medium text-white">{feed.name}</p>
																	{renderTags(feed)}
																</button>
															</div>
														);
													})}
												</div>
											) : null}
										</div>
									);
								})}
						</div>

						{isAppendVisible ? <form onSubmit={onSubmit} className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
							<p className="text-xs font-semibold uppercase tracking-widest text-slate-300">
								{editingFeedId ? 'Edit Feed' : 'Append Feed'}
							</p>
							<input
								value={formName}
								onChange={(event) => setFormName(event.target.value)}
								placeholder="Feed name"
								className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
							/>
							<input
								value={formM3uUrl}
								onChange={(event) => setFormM3uUrl(event.target.value)}
								placeholder="https://example.com/live.m3u8"
								className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
							/>
							<select
								value={formType}
								onChange={(event) => setFormType(event.target.value as 'tv' | 'cctv' | 'feed')}
								className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/30 uppercase"
							>
								<option value="feed">feed</option>
								<option value="tv">tv</option>
								<option value="cctv">cctv</option>
							</select>
							<input
								value={formCountry}
								onChange={(event) => setFormCountry(event.target.value)}
								placeholder="Country (e.g. usa, france)"
								className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
							/>
							<input
								value={formCategory}
								onChange={(event) => setFormCategory(event.target.value)}
								placeholder="Category (e.g. news, sports)"
								className="w-full rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white outline-none focus:border-white/30"
							/>

							<div className="flex gap-2">
								<button
									type="submit"
									disabled={isSaving}
									className="rounded-lg bg-white/90 px-3 py-1.5 text-xs font-semibold text-black transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-60"
								>
									{editingFeedId ? 'Save' : 'Append'}
								</button>

								{editingFeedId ? (
									<button
										type="button"
										onClick={() => {
											resetForm();
											setIsAppendVisible(false);
										}}
										disabled={isSaving}
										className="rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-100 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-60"
									>
										Cancel
									</button>
								) : null}
							</div>
						</form> : null}
					</div> : null}

					<div className="flex min-h-0 flex-col rounded-2xl border border-white/10 bg-black/30 p-3">
						{isMultiplexActive && selectedSourceCount ? (
							<div
								className="grid min-h-0 flex-1 gap-2"
								style={{
									gridTemplateColumns: `repeat(${multiplexGrid.columns}, minmax(0, 1fr))`,
									gridTemplateRows: `repeat(${multiplexGrid.rows}, minmax(0, 1fr))`
								}}
							>
								{selectedLocalCameras.map((camera) => (
									<div key={camera.id} className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-black/50">
										<p className="truncate border-b border-white/10 px-2 py-1 text-xs text-slate-200">{camera.name}</p>
										<Suspense fallback={<CameraFallback />}>
											<CameraView key={camera.id} deviceId={camera.deviceId} detection={detection} detectionEnabled={isDetectionEnabled(camera.id)} onUnavailable={refreshLocalCameras} />
										</Suspense>
									</div>
								))}
								{selectedFeeds.map((feed) => (
									<div key={feed.id} className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-black/50">
										<p className="truncate border-b border-white/10 px-2 py-1 text-xs text-slate-200">{feed.name}</p>
										<FeedPlayer key={`multi-${feed.id}`} url={feed.m3uUrl} controls={arePlayerControlsVisible} detection={detection} detectionEnabled={isDetectionEnabled(feed.id)} />
									</div>
								))}
							</div>
						) : isWebcamPrimary ? (
							<>
								<div className="mb-2">
									<p className="text-sm font-medium text-white">{selectedLocalCameras[0]?.name ?? 'Local camera'}</p>
									<span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">local · camera</span>
								</div>
								<div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-white/10 bg-black">
									<Suspense fallback={<CameraFallback />}>
										<CameraView deviceId={selectedLocalCameras[0]?.deviceId} detection={detection} detectionEnabled={isDetectionEnabled(selectedLocalCameras[0].id)} onUnavailable={refreshLocalCameras} />
									</Suspense>
								</div>
							</>
						) : selectedFeed ? (
							<>
								<div className="mb-2">
									<p className="text-sm font-medium text-white">{selectedFeed.name}</p>
									{renderTags(selectedFeed)}
								</div>
								<div className="relative min-h-0 flex-1 overflow-hidden rounded-xl border border-white/10 bg-black">
									<FeedPlayer key={selectedFeed.id} url={selectedFeed.m3uUrl} controls={arePlayerControlsVisible} detection={detection} detectionEnabled={isDetectionEnabled(selectedFeed.id)} />
								</div>
							</>
						) : isSourcePending ? (
							<div role="status" aria-label="Loading feed" className="flex flex-1 flex-col gap-2">
								<Skeleton className="h-5 w-40" />
								<Skeleton className="min-h-0 w-full flex-1" />
							</div>
						) : (
							<div className="flex flex-1 items-center justify-center rounded-xl border border-white/10 bg-white/5">
								<p className="text-sm text-slate-300">Select a feed from the list to start playback.</p>
							</div>
						)}
					</div>
					{isDetectionPanelOpen && <aside id="feed-detection-panel" aria-label="Detection settings" className="min-h-0 overflow-y-auto rounded-2xl border border-white/10 bg-black/70 p-4">
						<h2 className="mb-4 text-sm font-semibold">Detection</h2>
						{activeDetectionSource ? <>
							<label className="mb-4 block text-xs text-slate-300">
								Source
								<select value={activeDetectionSource.id} onChange={(event) => setDetectionSourceId(event.target.value)}
									className="mt-1 w-full rounded-md border border-white/15 bg-zinc-900 px-2 py-2 text-sm text-white">
									{detectionSources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
								</select>
							</label>
							<Toggle label="Enable detection" checked={isDetectionEnabled(activeDetectionSource.id)}
								onChange={(enabled) => setDetectionBySource((previous) => ({ ...previous, [activeDetectionSource.id]: enabled }))} />
							<p className="mt-2 text-xs text-slate-500">Detection is enabled separately for each open source.</p>
						</> : <p className="text-xs text-slate-400">Open a feed or camera to enable detection.</p>}
						<div className="mt-5 space-y-4 border-t border-white/10 pt-4">
							<p className="text-xs text-slate-400">Model and options apply to all enabled sources.</p>
							<DetectionModelPicker value={detection.model} statuses={modelStatuses}
								onChange={(model) => setDetection((previous) => ({ ...previous, model }))} />
							<div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-3 text-xs">
								<p className="text-slate-300">Size: {modelStatus.bytes ? formatModelSize(modelStatus.bytes) : `~${formatModelSize(MODELS[detection.model].estimatedBytes)}`}</p>
								<p role="status" className={modelStatus.phase === 'error' ? 'text-rose-300' : 'text-slate-400'}>
									{modelStatus.phase === 'checking' && 'Checking browser storage…'}
									{modelStatus.phase === 'available' && 'Not downloaded'}
									{modelStatus.phase === 'downloading' && `Downloading… ${Math.round((modelStatus.progress ?? 0) * 100)}%`}
									{modelStatus.phase === 'saving' && 'Saving to browser storage…'}
									{modelStatus.phase === 'downloaded' && 'Downloaded in this browser'}
									{modelStatus.phase === 'error' && modelStatus.error}
								</p>
								{modelStatus.phase === 'downloading' && <progress className="w-full" aria-label="Model download progress" max={1} value={modelStatus.progress ?? 0} />}
								{modelStatus.phase === 'downloaded'
									? <Button size="sm" variant="secondary" onClick={() => void removeDetectionModel(detection.model).catch((error: unknown) => console.error('Unable to remove model:', error))}>Remove download</Button>
									: <Button size="sm" variant="secondary" disabled={modelStatus.phase === 'checking' || modelStatus.phase === 'downloading' || modelStatus.phase === 'saving'}
										onClick={() => void downloadModel(detection.model).catch((error: unknown) => console.error('Unable to download model:', error))}>
										{modelStatus.phase === 'error' ? 'Retry download' : 'Download model'}
									</Button>}
							</div>
							<label className="block text-xs text-slate-300">
								Confidence threshold: {detection.threshold.toFixed(2)}
								<input type="range" min="0.2" max="0.9" step="0.05" value={detection.threshold}
									onChange={(event) => setDetection((previous) => ({ ...previous, threshold: Number(event.target.value) }))} className="mt-2 w-full" />
							</label>
							<DetectionClassPicker value={detection.classes}
								onChange={(classes) => setDetection((previous) => ({ ...previous, classes }))} />
							<Link to="/flir" className="inline-block text-xs text-emerald-300 hover:text-emerald-200">Open FLIR view</Link>
						</div>
					</aside>}
				</div>

				{contextMenu && selectedContextFeed ? (
					<div
						className="fixed z-30 min-w-32 rounded-md border border-white/15 bg-black/95 p-1 text-xs shadow-xl backdrop-blur"
						style={{ left: contextMenu.x, top: contextMenu.y }}
						onClick={(event) => event.stopPropagation()}
						onContextMenu={(event) => event.preventDefault()}
					>
						<button
							type="button"
							onClick={() => {
								startEdit(selectedContextFeed);
								closeContextMenu();
							}}
							className="block w-full rounded px-3 py-1.5 text-left text-slate-100 hover:bg-white/10"
						>
							Edit
						</button>
						<button
							type="button"
							onClick={() => {
								onDelete(selectedContextFeed);
								closeContextMenu();
							}}
							disabled={isSaving}
							className="block w-full rounded px-3 py-1.5 text-left text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
						>
							Delete
						</button>
					</div>
				) : null}
			</div>
		</div>
	);
};

export default FeedsPage;
