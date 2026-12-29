import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { HiOutlineArrowPath, HiOutlineChevronRight, HiOutlineCube, HiOutlineShoppingBag, HiOutlineSquares2X2, HiOutlineViewColumns, HiOutlineXMark } from 'react-icons/hi2';
import { LuWorkflow } from 'react-icons/lu';
import type { Order, OrderLine, OrderStatus, PaymentStatus } from '../../api/orders';
import useDocumentTitle from '../../hooks/useDocumentTitle';
import { useAppHeader } from '../../components/Header/appHeader';
import Alert from '../../ui/Alert';
import AppToolbar from '../../ui/AppToolbar';
import Button from '../../ui/Button';
import EmptyState from '../../ui/EmptyState';
import ScrollArea from '../../ui/ScrollArea';
import SearchBar from '../../ui/SearchBar';
import SegmentedControl from '../../ui/SegmentedControl';
import MultiSelect from '../../ui/MultiSelect';
import { DateRangePicker } from '../../ui/DatePicker';
import { describeDateRange, rangeToISO, type DateRange, type RangePreset } from '../../ui/dateRange';
import Skeleton from '../../ui/Skeleton';
import Sparkline from '../../ui/Sparkline';
import StatTile from '../../ui/StatTile';
import { SectionTitle } from '../../ui/Typography';
import ViewModeControl, { type ViewMode } from '../../ui/ViewModeControl';
import CustomerDetail from './CustomerDetail';
import CustomersView, { CustomerFigures } from './CustomersView';
import OrderDetail from './OrderDetail';
import OrdersGrid, { OrdersBoard } from './OrdersGrid';
import OrdersOnboarding, { type MerchantSources } from './OrdersOnboarding';
import { fetchGraphOrders, fetchGraphOrderSources, fetchGraphProducts, fetchGraphs, type GraphOrderSource, type Product } from '../../api/graphs';
import Select from '../../ui/Select';
import ProductDetail from './ProductDetail';
import ProductsView, { ProductFigures } from './ProductsView';
import { PRODUCT_SORTS, matcher, productStatusOptions, salesOf, searchProducts, sortProducts, stockLevel, stockOptions, type ProductSort, type StockLevel } from './products';
import { channelsOf, customerKey, customerSegments, customersOf, filterOrders, inSegment, ordersOfCustomer, searchCustomers, sortCustomers, statsOf, type CustomerSegment, type CustomerSort } from './live';
import PanelBack from './PanelBack';
import { fetchShopifyStores } from '../../api/shopify';
import { fetchPrestashopStores } from '../../api/prestashop';
import { useEnvironments } from '../../core/environments/context';
import { PaymentPill, StatusPill } from './StatusPills';
import { breakdownOf, count, money, paymentOptions, rowDate, statusOptions, trendOf } from './labels';
import { ItemsSummary } from './ProductThumbs';

/** Rows drawn at first, then more on demand: a feed can hold thousands of orders. */
const PAGE = 200;
type View = 'orders' | 'customers' | 'products';
type CustomerFilter = { key: string; label: string };
const DEFAULT_RANGE: DateRange = { type: 'relative', amount: 30, unit: 'day' };
/** A short list: the column stays within the calendar's height; "Last…" covers the rest. */
const PERIOD_PRESETS: RangePreset[] = [
  { label: 'Today', value: { type: 'preset', preset: 'today' } },
  { label: 'Yesterday', value: { type: 'preset', preset: 'yesterday' } },
  { label: 'Last 7 days', value: { type: 'relative', amount: 7, unit: 'day' } },
  { label: 'Last 30 days', value: DEFAULT_RANGE },
  { label: 'Last 90 days', value: { type: 'relative', amount: 90, unit: 'day' } },
  { label: 'This month', value: { type: 'preset', preset: 'thisMonth' } },
  { label: 'Last 12 months', value: { type: 'relative', amount: 12, unit: 'month' } },
  { label: 'All time', value: null },
];
/** What the "To ship" and "Awaiting payment" figures count, applied as filters when clicked. */
const TO_SHIP: OrderStatus[] = ['confirmed', 'processing'];
const AWAITING_PAYMENT: PaymentStatus[] = ['unpaid', 'partially_paid'];
const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((item) => b.includes(item));
const feedKey = (source: { graphId: string; nodeId: string }) => `${source.graphId}:${source.nodeId}`;
const LAYOUT_KEY = 'orders:viewMode';
/** In grid mode: cards in one flow, or in one column per status (a board). */
const GRID_MODE_KEY = 'orders:gridMode';
type GridMode = 'cards' | 'columns';
const CUSTOMER_SORT_KEY = 'orders:customerSort';
const DEFAULT_CUSTOMER_SORT: CustomerSort = { key: 'lastOrder', dir: 'desc' };
function readCustomerSort(): CustomerSort {
  try {
    const saved = JSON.parse(localStorage.getItem(CUSTOMER_SORT_KEY) ?? 'null') as CustomerSort | null;
    return saved && typeof saved.key === 'string' && (saved.dir === 'asc' || saved.dir === 'desc') ? saved : DEFAULT_CUSTOMER_SORT;
  } catch { return DEFAULT_CUSTOMER_SORT; }
}
/**
 * What the side panel shows, with what was opened before it: an order opened from a customer, a product from an order
 * line… "Back" returns to the previous one. A product comes from the catalog list (id) or from an order line (matched).
 */
type PanelEntry = { type: 'order'; id: string } | { type: 'customer'; key: string } | { type: 'product'; id: string } | { type: 'product'; line: Pick<OrderLine, 'sku' | 'name'> };
const sameEntry = (a: PanelEntry, b: PanelEntry) => JSON.stringify(a) === JSON.stringify(b);
/** How long the order figures take to leave before the breakdown comes in (and back): see .stat-tile-out. */
const SWAP_MS = 240;
const percent = (part: number, whole: number) => whole ? `${Math.round((part / whole) * 1000) / 10}%` : '—';

/**
 * Orders always come from a feed: a graph's Orders output, read live from the shop (nothing copied here). The list,
 * filters, figures, charts and customers are computed from the feed; without one, the page explains how to connect it.
 */
export default function OrdersPage() {
  useDocumentTitle('ORDERS - SERVERHUB');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const feed = searchParams.get('feed') ?? '';
  const [feeds, setFeeds] = useState<GraphOrderSource[] | null>(null);
  const [feedOrders, setFeedOrders] = useState<{ key: string; orders: Order[]; warnings: string[] } | null>(null);
  /** Warnings closed by the user (`feed + message`), until the page is reloaded. */
  const [dismissedWarnings, setDismissedWarnings] = useState<string[]>([]);
  const [feedVersion, setFeedVersion] = useState(0);
  const [view, setView] = useState<View>('orders');
  const [panel, setPanel] = useState<PanelEntry[]>([]);
  /** How the panel's content comes in: opened from a list, forward (deeper) or back. */
  const [panelMotion, setPanelMotion] = useState<'open' | 'forward' | 'back'>('open');
  /** From a list: the panel starts over. From inside the panel: the entry goes on top, "Back" returns. */
  const openPanel = useCallback((entry: PanelEntry, from: 'list' | 'panel' = 'list') => {
    setPanelMotion(from === 'list' ? 'open' : 'forward');
    setPanel((stack) => from === 'list' ? [entry] : stack.length && sameEntry(stack[stack.length - 1], entry) ? stack : [...stack, entry]);
  }, []);
  const closePanel = useCallback(() => setPanel([]), []);
  const backPanel = useCallback(() => { setPanelMotion('back'); setPanel((stack) => stack.slice(0, -1)); }, []);
  const changeView = (next: View) => { if (next !== view) setPanel([]); setView(next); };
  const [customerSort, setCustomerSort] = useState<CustomerSort>(readCustomerSort);
  /** The customers tab's segment filter, from its figures: new in the period, or ordered twice or more. */
  const [segment, setSegment] = useState<CustomerSegment | null>(null);
  const changeCustomerSort = (sort: CustomerSort) => { setCustomerSort(sort); localStorage.setItem(CUSTOMER_SORT_KEY, JSON.stringify(sort)); };
  /** Orders as a table (every detail) or as cards (an overview with more orders on screen). */
  const [layout, setLayout] = useState<ViewMode>(() => localStorage.getItem(LAYOUT_KEY) === 'grid' ? 'grid' : 'list');
  const changeLayout = (mode: ViewMode) => { setLayout(mode); localStorage.setItem(LAYOUT_KEY, mode); };
  const [gridMode, setGridMode] = useState<GridMode>(() => localStorage.getItem(GRID_MODE_KEY) === 'columns' ? 'columns' : 'cards');
  const changeGridMode = (mode: GridMode) => { setGridMode(mode); localStorage.setItem(GRID_MODE_KEY, mode); };
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [statuses, setStatuses] = useState<OrderStatus[]>([]);
  const [payments, setPayments] = useState<PaymentStatus[]>([]);
  const [channelFilter, setChannelFilter] = useState<string[]>([]);
  const [range, setRange] = useState<DateRange | null>(DEFAULT_RANGE);
  /** Bumped by Refresh: relative ranges ("Last 24 hours") are read again from the clock. */
  const [clock, setClock] = useState(0);
  const [customer, setCustomer] = useState<CustomerFilter | null>(null);
  /** The revenue tile opened: the other tiles show what is left after taxes, shipping and purchase costs. */
  const [breakdown, setBreakdown] = useState(false);
  /** The figures drawn: they follow `breakdown` once the previous tiles have left. */
  const [figures, setFigures] = useState<'orders' | 'breakdown'>('orders');
  const [leaving, setLeaving] = useState(false);
  /** Tiles animate only once a swap has happened, not when the page opens. */
  const [swapped, setSwapped] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sources, setSources] = useState<MerchantSources | null>(null);
  // Products: the catalog plugged into the feed's Orders output, read live when the tab opens.
  const [catalogData, setCatalogData] = useState<{ key: string; products: Product[]; warnings: string[] } | null>(null);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [productStatuses, setProductStatuses] = useState<string[]>([]);
  const [stockFilter, setStockFilter] = useState<StockLevel[]>([]);
  const [productSort, setProductSort] = useState<ProductSort>('sales');
  const [productsShown, setProductsShown] = useState(PAGE);
  const { isAppEnabled, canSet } = useEnvironments();
  const graphAvailable = isAppEnabled('graph');

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  // The feed is read whole once (and again on Refresh); everything else is computed from it.
  useEffect(() => {
    if (!feed) { setFeedOrders(null); return; }
    const [graphId, nodeId] = [feed.slice(0, feed.indexOf(':')), feed.slice(feed.indexOf(':') + 1)];
    const controller = new AbortController();
    setLoading(true);
    setError('');
    setFeedOrders((previous) => previous?.key === feed ? previous : null);
    fetchGraphOrders(graphId, nodeId, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setFeedOrders({ key: feed, orders: result.orders, warnings: result.warnings }); })
      .catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Unable to read this feed.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [feed, feedVersion]);

  // Merchant sources (for the onboarding) and the feeds: Shopify and PrestaShop stores, graphs with an Orders output.
  const loadSources = useCallback(async () => {
    const [stores, prestashop, graphs, liveFeeds] = await Promise.all([
      fetchShopifyStores().then((result) => result.stores).catch(() => []),
      fetchPrestashopStores().then((result) => result.stores).catch(() => []),
      graphAvailable ? fetchGraphs().then((list) => list.filter((graph) => graph.outputs.includes('orders'))).catch(() => null) : Promise.resolve([]),
      graphAvailable ? fetchGraphOrderSources().catch(() => null) : Promise.resolve([]),
    ]);
    // A failed listing keeps what was known rather than hiding the feeds.
    setFeeds((previous) => liveFeeds === null ? previous ?? [] : JSON.stringify(previous) === JSON.stringify(liveFeeds) ? previous : liveFeeds);
    setSources((previous) => ({ stores, prestashop, graphs: graphs ?? previous?.graphs ?? [] }));
  }, [graphAvailable]);
  useEffect(() => {
    void loadSources();
    // Coming back from Sources or Graph in another tab: what is connected may have changed.
    const onFocus = () => { void loadSources(); };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [loadSources]);

  const chooseFeed = useCallback((key: string) => {
    setPanel([]); setChannelFilter([]); setCustomer(null); setStatuses([]); setPayments([]); setShown(PAGE);
    setProductStatuses([]); setStockFilter([]); setProductsShown(PAGE);
    setSearchParams((params) => { const next = new URLSearchParams(params); next.set('feed', key); return next; }, { replace: true });
  }, [setSearchParams]);
  // Always on a feed: the first one when none is chosen, or when the chosen one is gone.
  useEffect(() => {
    if (feeds?.length && !feeds.some((item) => feedKey(item) === feed)) chooseFeed(feedKey(feeds[0]));
  }, [feeds, feed, chooseFeed]);

  /** The catalog is read for the Products tab, or when the panel shows a product (opened from an order line). */
  const needCatalog = view === 'products' || panel.some((entry) => entry.type === 'product');
  const refresh = useCallback(() => {
    setClock((value) => value + 1);
    setFeedVersion((value) => value + 1);
    if (needCatalog) setCatalogVersion((value) => value + 1);
    void loadSources();
  }, [loadSources, needCatalog]);

  const feedGraph = feed.slice(0, feed.indexOf(':'));
  /** The feed's catalog (the feed itself, read through its Products input), or '' when nothing is plugged into it. */
  const catalog = feeds?.find((item) => feedKey(item) === feed)?.products ? feed : '';
  useEffect(() => {
    if (!needCatalog || !catalog) return;
    const [graphId, nodeId] = [catalog.slice(0, catalog.indexOf(':')), catalog.slice(catalog.indexOf(':') + 1)];
    const controller = new AbortController();
    setCatalogLoading(true);
    setCatalogError('');
    fetchGraphProducts(graphId, nodeId, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setCatalogData({ key: catalog, products: result.products, warnings: result.warnings }); })
      .catch((reason) => { if (!controller.signal.aborted) setCatalogError(reason instanceof Error ? reason.message : 'Unable to read this catalog.'); })
      .finally(() => { if (!controller.signal.aborted) setCatalogLoading(false); });
    return () => controller.abort();
  }, [needCatalog, catalog, catalogVersion]);

  const { from, to } = useMemo(() => rangeToISO(range), [range, clock]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = useMemo(() => feedOrders?.key === feed ? feedOrders.orders : null, [feedOrders, feed]);
  /** The period and channels: what the figures and charts count. */
  const scoped = useMemo(() => all ? filterOrders(all, { from, to, channel: channelFilter }) : [], [all, from, to, channelFilter]);
  /** The list: every filter; a customer filter spans all time. */
  const orders = useMemo(() => all ? filterOrders(all, {
    q: debouncedQuery || undefined, status: statuses, paymentStatus: payments, channel: channelFilter,
    from: customer ? undefined : from, to: customer ? undefined : to, customer: customer?.key,
  }) : [], [all, debouncedQuery, statuses, payments, channelFilter, from, to, customer]);
  const stats = useMemo(() => all ? statsOf(scoped) : null, [all, scoped]);
  /** Orders of each status in the list (every filter), for the board's column headers. */
  const boardTotals = useMemo(() => orders.reduce<Partial<Record<OrderStatus, number>>>((acc, order) => { acc[order.status] = (acc[order.status] ?? 0) + 1; return acc; }, {}), [orders]);
  const channels = useMemo(() => all ? channelsOf(all) : [], [all]);
  const allCustomers = useMemo(() => all ? customersOf(all) : [], [all]);
  const currency = stats?.revenue[0]?.currency ?? 'EUR';
  const segments = useMemo(() => customerSegments(allCustomers, scoped, from), [allCustomers, scoped, from]);
  const customers = useMemo(() => sortCustomers(searchCustomers(allCustomers, debouncedQuery).filter((item) => inSegment(item, segment, segments.fresh)), customerSort, currency),
    [allCustomers, debouncedQuery, segment, segments, customerSort, currency]);
  const trend = useMemo(() => trendOf(scoped, range, currency), [scoped, range, currency, clock]); // eslint-disable-line react-hooks/exhaustive-deps
  const totals = useMemo(() => breakdownOf(scoped, currency), [scoped, currency]);
  const products = useMemo(() => catalogData?.key === catalog ? catalogData.products : null, [catalogData, catalog]);
  const findProduct = useMemo(() => matcher(products ?? []), [products]);
  /** An entry of the panel with what it shows; a product of a line is undefined while the catalog loads, null when no product matches. */
  const resolve = useCallback((entry: PanelEntry) => {
    if (entry.type === 'order') return { entry, order: all?.find((order) => order.id === entry.id) ?? null };
    if (entry.type === 'customer') return { entry, customer: allCustomers.find((item) => item.key === entry.key) ?? null };
    if (!products) return { entry, product: undefined };
    return { entry, product: ('id' in entry ? products.find((product) => product.id === entry.id) : findProduct(entry.line)) ?? null };
  }, [all, allCustomers, products, findProduct]);
  const top = panel.length ? resolve(panel[panel.length - 1]) : null;
  const previous = panel.length > 1 ? resolve(panel[panel.length - 2]) : null;
  const selectedId = top && 'order' in top ? top.order?.id ?? null : null;
  const selectedCustomerKey = top && 'customer' in top ? top.customer?.key ?? null : null;
  const selectedProductId = top && 'product' in top ? top.product?.id ?? null : null;
  const back = previous ? {
    label: 'order' in previous ? `order ${previous.order?.reference ?? ''}` : 'customer' in previous ? previous.customer?.name || previous.customer?.email || 'customer' : previous.product?.title || 'product',
    onBack: backPanel,
  } : undefined;
  /** Sales of each product over the period and channels, from the order feed's lines. */
  const productSales = useMemo(() => salesOf(products ?? [], scoped, currency), [products, scoped, currency]);
  const visibleProducts = useMemo(() => sortProducts(searchProducts(products ?? [], debouncedQuery)
    .filter((product) => (!productStatuses.length || productStatuses.includes(product.status)) && (!stockFilter.length || stockFilter.includes(stockLevel(product)))),
  productSort, productSales), [products, debouncedQuery, productStatuses, stockFilter, productSort, productSales]);
  useEffect(() => { setProductsShown(PAGE); }, [debouncedQuery, productStatuses, stockFilter, productSort]);
  useEffect(() => {
    const target = breakdown ? 'breakdown' : 'orders';
    if (target === figures) { setLeaving(false); return; }
    setLeaving(true);
    setSwapped(true);
    const timer = window.setTimeout(() => { setFigures(target); setLeaving(false); }, SWAP_MS);
    return () => window.clearTimeout(timer);
  }, [breakdown, figures]);
  useEffect(() => { setShown(PAGE); }, [debouncedQuery, statuses, payments, channelFilter, from, to, customer]);

  /** The orders list filtered on a customer (all time); the panel stays open. */
  function showCustomer(key: string, label: string) {
    setCustomer({ key, label });
    setView('orders');
    setQuery('');
    setStatuses([]);
    setPayments([]);
  }

  const clearFilters = () => { setQuery(''); setStatuses([]); setPayments([]); setChannelFilter([]); setCustomer(null); setProductStatuses([]); setStockFilter([]); setSegment(null); };
  const activeFilters = view === 'products'
    ? productStatuses.length + stockFilter.length + (debouncedQuery ? 1 : 0)
    : view === 'customers' ? (segment ? 1 : 0) + (debouncedQuery ? 1 : 0)
    : statuses.length + payments.length + channelFilter.length + (customer ? 1 : 0) + (debouncedQuery ? 1 : 0);
  const filtered = activeFilters > 0;
  const toShipOnly = sameSet(statuses, TO_SHIP);
  const awaitingOnly = sameSet(payments, AWAITING_PAYMENT);
  const live = feeds?.find((item) => feedKey(item) === feed);
  const onboarding = feeds !== null && feeds.length === 0 && !!sources;
  const starting = !error && !onboarding && !all;
  const dashboard = !onboarding && !!feed;
  const mainRevenue = stats?.revenue[0];
  /** Orders that count in revenue and items (not cancelled, returned, refunded or failed). */
  const paidOrders = stats?.revenue.reduce((sum, entry) => sum + entry.orders, 0) ?? 0;
  const chart = (values: number[], label: string, format: (value: number) => string, color?: string) =>
    <Sparkline values={values} labels={trend.labels} label={label} format={format} color={color} />;
  const cash = (value: number) => money(value, currency);
  const costCoverage = totals.items ? totals.costedItems / totals.items : 0;
  /**
   * The four tiles after Revenue: they leave and come in one after the other when the breakdown opens or closes.
   * In the breakdown each one follows from the previous (chevrons between them, on one row only).
   */
  const swapTile = (index: number, tile: ReactNode) => <div key={`${figures}-${index}`}
    className={`relative flex min-w-0 [&>*]:flex-1 ${leaving ? 'stat-tile-out' : swapped ? 'stat-tile-in' : ''}`}
    style={{ '--tile-delay': `${index * (leaving ? 30 : 45)}ms` } as CSSProperties}>
    {figures === 'breakdown' && <span aria-hidden="true" className="absolute -left-1.5 top-1/2 z-10 hidden -translate-x-1/2 -translate-y-1/2 bg-black py-1 text-gray-400 xl:block">
      <HiOutlineChevronRight className="h-6 w-6" strokeWidth={2} />
    </span>}
    {tile}
  </div>;

  /** Feed warnings come from the graph node's settings ("Keep at most"…): a button opens that node in Graph. */
  const openNode = (key: string) => {
    const [graphId, nodeId] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    return <Button size="sm" variant="secondary" onClick={() => navigate(`/graph/${encodeURIComponent(graphId)}?node=${encodeURIComponent(nodeId)}`)}>
      <LuWorkflow className="h-4 w-4" /> Edit in Graph
    </Button>;
  };

  const feedWarnings = (key: string, warnings: string[], className: string) => warnings.filter((warning) => !dismissedWarnings.includes(`${key}\n${warning}`))
    .map((warning) => <div key={warning} className={className}>
      <Alert tone="warning" title={warning} action={openNode(key)} onDismiss={() => setDismissedWarnings((previous) => [...previous, `${key}\n${warning}`])} />
    </div>);

  /** Columns: one column per status; the board scrolls with the figures, like the list. */
  const board = view === 'orders' && layout === 'grid' && gridMode === 'columns' && orders.length > 0;
  const gridTitle = (
    <div className="mb-3 flex shrink-0 items-baseline gap-2 px-1">
      <SectionTitle>Orders</SectionTitle>
      <span className="text-xs tabular-nums text-gray-500">{orders.length.toLocaleString('en-US')}</span>
      {/* On the board, what is loaded and "Show more" sit here: the board has no bottom bar. */}
      {board && orders.length > shown && <span className="ml-auto flex items-center gap-2 self-center">
        <span className="text-[11px] tabular-nums text-gray-500">{shown.toLocaleString('en-US')} shown</span>
        <Button size="sm" variant="secondary" onClick={() => setShown(shown + PAGE)}>Show more</Button>
      </span>}
      <div role="group" aria-label="Card layout" className={`${board && orders.length > shown ? '' : 'ml-auto '}flex gap-1 self-center rounded-lg border border-white/15 p-0.5`}>
        {([{ value: 'cards', label: 'Grid', icon: HiOutlineSquares2X2 }, { value: 'columns', label: 'Columns', icon: HiOutlineViewColumns }] as const).map(({ value: mode, label, icon: Icon }) => (
          <button key={mode} type="button" aria-pressed={gridMode === mode} onClick={() => changeGridMode(mode)} title={mode === 'columns' ? 'One column per status' : 'Cards in one grid'}
            className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-emerald-300 ${
              gridMode === mode ? 'bg-white text-black' : 'text-gray-400 hover:bg-white/5 hover:text-gray-300'}`}>
            <Icon className="h-3.5 w-3.5" aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
    </div>
  );
  const pager = <div className="flex shrink-0 items-center justify-between gap-3 px-3 py-3 text-[11px] text-gray-500">
    <span>{Math.min(shown, orders.length).toLocaleString('en-US')} of {orders.length.toLocaleString('en-US')} order{orders.length > 1 ? 's' : ''}</span>
    {orders.length > shown && <Button size="sm" variant="secondary" onClick={() => setShown(shown + PAGE)}>Show more</Button>}
  </div>;

  useAppHeader({
    menus: [
      { label: 'File', items: [
        { name: 'Connect a shop (Graph)…', action: () => navigate('/graph') },
        ...(live ? [{ name: 'Open the graph of this feed', action: () => navigate(`/graph/${encodeURIComponent(live.graphId)}`) }] : []),
      ] },
      { label: 'View', items: [
        { name: 'Orders', action: () => changeView('orders') },
        { name: 'Customers', action: () => changeView('customers') },
        { name: 'Products', action: () => changeView('products') },
        { name: layout === 'grid' ? 'Orders as a list' : 'Orders as cards', disabled: view !== 'orders', action: () => changeLayout(layout === 'grid' ? 'list' : 'grid') },
        { name: layout === 'grid' && gridMode === 'columns' ? 'Cards in one grid' : 'Cards in status columns', disabled: view !== 'orders',
          action: () => { changeLayout('grid'); changeGridMode(layout === 'grid' && gridMode === 'columns' ? 'cards' : 'columns'); } },
        { name: breakdown ? 'Hide the revenue breakdown' : 'Revenue breakdown', disabled: !dashboard, action: () => setBreakdown(!breakdown) },
        { name: 'Clear filters', disabled: !filtered, action: clearFilters },
        { name: 'Refresh', shortcut: 'R', action: refresh },
      ] },
    ],
    status: { tone: error ? 'error' : loading || catalogLoading ? 'pending' : 'idle', text: error || (loading ? 'Reading the feed...' : catalogLoading ? 'Reading the catalog...' : '') },
    // The feed: a graph's Orders output, read live from the shop.
    selection: !feeds?.length ? undefined : {
      label: 'Feed', value: feed, placeholder: 'Choose a feed', disabled: false,
      options: feeds.map((item) => ({ value: feedKey(item), label: item.name, detail: 'Live from Graph' })),
      onChange: chooseFeed,
    },
  });

  return (
    <div className="h-full w-full overflow-auto bg-black text-white lg:overflow-hidden"
      style={{ backgroundImage: 'radial-gradient(circle, rgba(255,255,255,0.12) 1px, transparent 1px)', backgroundSize: '26px 26px' }}>
      <main className="flex min-h-full flex-col px-4 pt-1.5 sm:px-6 lg:h-full lg:min-h-0">
        <AppToolbar title="Orders" className="-mx-4 sm:-mx-6">
          {dashboard && <>
          <SearchBar label={`Search ${view}`} className="min-w-[180px] flex-1" value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={view === 'orders' ? 'Reference, customer, email, product, SKU…' : view === 'products' ? 'Name, brand, category, SKU, barcode…' : 'Name, email, phone, company…'} />
          <SegmentedControl label="View" hideLabel value={view} onChange={changeView}
            options={[{ value: 'orders', label: 'Orders' }, { value: 'customers', label: 'Customers' }, { value: 'products', label: 'Products' }]} />
          <DateRangePicker label="Period" value={range} onChange={setRange} presets={PERIOD_PRESETS} />
          {view === 'orders' && <>
            <ViewModeControl value={layout} onChange={changeLayout} />
            <MultiSelect label="Status" prefix="Status" placeholder="All" value={statuses} onChange={setStatuses} options={statusOptions(stats?.byStatus ?? {})} />
            <MultiSelect label="Payment" prefix="Payment" placeholder="All" value={payments} onChange={setPayments} options={paymentOptions(stats?.byPayment ?? {})} />
          </>}
          {view === 'products' && products && <>
            <MultiSelect label="Product status" prefix="Status" placeholder="All" value={productStatuses} onChange={setProductStatuses} options={productStatusOptions(products)} />
            <MultiSelect label="Stock" prefix="Stock" placeholder="All" value={stockFilter} onChange={setStockFilter} options={stockOptions(products)} />
            <Select label="Sort products" prefix="Sort" value={productSort} onChange={setProductSort} options={PRODUCT_SORTS} />
          </>}
          {channels.length > 1 && <MultiSelect label="Channel" prefix="Channel" placeholder="All" value={channelFilter} onChange={setChannelFilter}
            options={channels.map((item) => ({ value: item.channel, label: item.channel || 'No channel', count: item.count }))} />}
          {customer && view === 'orders' && <span className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-pink-400/40 bg-pink-500/10 pl-2.5 pr-1 text-xs text-pink-200">
            <span className="text-pink-300/70">Customer</span> <span className="max-w-[14rem] truncate">{customer.label}</span>
            <button type="button" aria-label="Clear customer filter" className="flex h-6 w-6 items-center justify-center rounded-md hover:bg-white/10" onClick={() => setCustomer(null)}><HiOutlineXMark className="h-3.5 w-3.5" /></button>
          </span>}
          {filtered && <button type="button" onClick={clearFilters}
            className="rounded-md px-2 py-1 text-[11px] text-gray-400 transition hover:bg-white/10 hover:text-white">
            Clear {activeFilters} filter{activeFilters > 1 ? 's' : ''}
          </button>}
          </>}
          {!dashboard && <div className="flex-1" />}
          <Button variant="secondary" onClick={refresh} aria-label="Refresh" title="Refresh (R)">
            <HiOutlineArrowPath className={`h-4 w-4 ${loading || catalogLoading ? 'animate-spin' : ''}`} />
          </Button>
        </AppToolbar>

        {feedOrders?.key === feed && feedWarnings(feed, feedOrders.warnings, 'mt-2')}

        {error && <div className="mt-3 rounded-lg bg-black">
          <Alert tone="danger" title={error} action={<Button size="sm" variant="secondary" onClick={refresh}>Retry</Button>} />
        </div>}

        {starting && <div role="status" className="-mx-4 flex flex-1 items-center justify-center gap-2 bg-black text-sm text-gray-400 sm:-mx-6">
          <HiOutlineArrowPath className="h-4 w-4 animate-spin" /> {feeds === null ? 'Looking for order feeds…' : 'Reading the feed…'}
        </div>}
        {onboarding && sources && <ScrollArea label="Get started with Orders" className="-mx-4 min-h-0 flex-1 bg-black sm:-mx-6">
          <OrdersOnboarding sources={sources} graphAvailable={graphAvailable} canManage={canSet('sources')} onNavigate={(to) => navigate(to)} />
        </ScrollArea>}
        {dashboard && all && <div className="-mx-4 flex min-w-0 flex-1 flex-col bg-black sm:-mx-6 lg:min-h-0 lg:flex-row" aria-busy={loading}>
          <section aria-label={view === 'orders' ? 'Orders' : 'Customers'} className="flex min-h-0 min-w-0 flex-1 flex-col">
            {/* The figures scroll with the list. */}
            <ScrollArea label={`${view === 'orders' ? 'Order' : view === 'products' ? 'Product' : 'Customer'} list`} className="min-h-48 lg:flex-1">
            <div className="grid grid-cols-2 gap-3 border-b border-white/10 px-4 py-3 sm:grid-cols-3 xl:grid-cols-5">
              {view === 'products' ? products
                ? <ProductFigures catalog={products} sales={productSales} currency={currency} period={describeDateRange(range)} stockFilter={stockFilter} onStockFilter={setStockFilter} />
                : <Skeleton className="col-span-full h-28 w-full" />
              : view === 'customers' ? <CustomerFigures customers={allCustomers} active={segments.active} fresh={segments.fresh} currency={currency}
                  period={describeDateRange(range)} segment={segment} onSegment={setSegment} />
              : stats ? <>
                <StatTile compact label={`Revenue · ${describeDateRange(range)}`} value={mainRevenue ? money(mainRevenue.total, mainRevenue.currency) : cash(0)}
                  active={breakdown} expanded={breakdown} onClick={() => setBreakdown(!breakdown)} actionLabel={breakdown ? 'Back to the order figures' : 'Break the revenue down: taxes, shipping, purchase costs'}
                  detail={breakdown ? 'Click to go back' : stats.revenue.length > 1 ? `+ ${stats.revenue.slice(1).map((entry) => money(entry.total, entry.currency)).join(' · ')}` : 'Click for the breakdown'}
                  trend={chart(trend.revenue, 'Revenue', cash)} />
                {(figures === 'breakdown' ? [
                  <StatTile compact className="opacity-80" label="Revenue excl. tax" value={cash(totals.exTax)} detail={`Taxes ${cash(totals.taxes)}`}
                    trend={chart(trend.exTax, 'Revenue excl. tax', cash)} />,
                  <StatTile compact className="opacity-80" label="Excl. tax & shipping" value={cash(totals.exTaxShipping)} detail={`Shipping ${cash(totals.shipping)}`}
                    trend={chart(trend.exTaxShipping, 'Revenue excl. tax and shipping', cash)} />,
                  <StatTile compact className="opacity-80" label="Purchase cost" value={totals.costedItems ? cash(totals.cost) : '—'}
                    detail={totals.costedItems ? `Known for ${percent(totals.costedItems, totals.items)} of items` : 'No purchase price in the lines'}
                    trend={chart(trend.cost, 'Purchase cost', cash, '#fdba74')} />,
                  <StatTile compact className="opacity-80" label="Net margin" value={totals.costedItems ? cash(totals.margin) : '—'}
                    detail={!totals.costedItems ? 'Needs purchase prices (product sheets)' : `${percent(totals.margin, totals.exTax)} of revenue excl. tax${costCoverage < 1 ? ' · costs partly known' : ''}`}
                    trend={totals.costedItems ? chart(trend.margin, 'Net margin', cash, '#6ee7b7') : undefined} />,
                ] : [
                  <StatTile compact label="Orders" value={count(stats.count)} detail={mainRevenue ? `Average ${money(mainRevenue.average, mainRevenue.currency)}` : 'No paid order'}
                    trend={chart(trend.orders, 'Orders', (value) => `${count(value)} order${value === 1 ? '' : 's'}`)} />,
                  <StatTile compact label="Items sold" value={count(stats.items)}
                    detail={paidOrders ? `${count(Math.round((stats.items / paidOrders) * 10) / 10)} per order` : 'Quantities of the lines'}
                    trend={chart(trend.items, 'Items sold', (value) => `${count(value)} item${value === 1 ? '' : 's'}`)} />,
                  <StatTile compact label="To ship" value={count(stats.toShip)} detail="Confirmed or being prepared" active={toShipOnly} actionLabel={toShipOnly ? 'Show every status' : 'Show orders to ship'}
                    onClick={() => { setView('orders'); setStatuses(toShipOnly ? [] : TO_SHIP); }} />,
                  <StatTile compact label="Awaiting payment" value={count(stats.awaitingPayment)} detail="Unpaid or partially paid" active={awaitingOnly} actionLabel={awaitingOnly ? 'Show every payment' : 'Show orders awaiting payment'}
                    onClick={() => { setView('orders'); setPayments(awaitingOnly ? [] : AWAITING_PAYMENT); }} />,
                ]).map((tile, index) => swapTile(index, tile))}
              </> : <Skeleton className="col-span-full h-28 w-full" />}
            </div>

            {view === 'products' && catalogData?.key === catalog && feedWarnings(catalog, catalogData.warnings, 'px-4 pt-2')}
            {board ? <div role="region" aria-label="Order board" className="flex flex-col p-2 sm:p-4">
              {gridTitle}
              <OrdersBoard orders={orders.slice(0, shown)} totals={boardTotals} statuses={statuses} selectedId={selectedId} onSelect={(id) => openPanel({ type: 'order', id })} />
            </div> : <div className="p-2 sm:p-4">
              {view === 'products' ? (
                !catalog && feeds !== null ? <EmptyState icon={<HiOutlineCube />} className="min-h-[40vh] justify-center" title="No catalog plugged into this feed."
                  description="In this feed's graph, wire the Products (ready) output of a Shopify or PrestaShop products node into the Products input of the Orders output: its products show up here, live, with their sales from the orders."
                  action={<Button variant="secondary" onClick={() => navigate(feedGraph ? `/graph/${encodeURIComponent(feedGraph)}` : '/graph')}><LuWorkflow className="h-4 w-4" /> Open the graph</Button>} />
                : catalogError ? <Alert tone="danger" title={catalogError} action={<Button size="sm" variant="secondary" onClick={() => setCatalogVersion((value) => value + 1)}>Retry</Button>} />
                : !products ? <div role="status" className="flex min-h-[30vh] items-center justify-center gap-2 text-sm text-gray-400"><HiOutlineArrowPath className="h-4 w-4 animate-spin" /> Reading the catalog…</div>
                : <ProductsView products={visibleProducts} sales={productSales} currency={currency} filtered={filtered} selectedId={selectedProductId}
                    onSelect={(id) => openPanel({ type: 'product', id })} onClearFilters={clearFilters} shown={productsShown} onShowMore={() => setProductsShown(productsShown + PAGE)} />
              ) : view === 'customers' ? (
                <CustomersView customers={customers} query={debouncedQuery} filtered={filtered} onClearFilters={clearFilters} busy={false} sort={customerSort} onSort={changeCustomerSort}
                  selectedKey={selectedCustomerKey} onOpen={(target) => openPanel({ type: 'customer', key: target.key })} />
              ) : !orders.length ? (
                <EmptyState icon={<HiOutlineShoppingBag />} className="min-h-[40vh] justify-center"
                  title={filtered ? 'No orders match these filters.' : 'No orders in this period.'}
                  description={filtered ? 'Try another search or clear the filters.' : 'The feed has no order in this period: choose a longer one.'}
                  action={filtered ? <Button variant="secondary" onClick={clearFilters}>Clear filters</Button> : undefined} />
              ) : (<>
                {layout === 'grid' ? <>
                  {gridTitle}
                  <OrdersGrid orders={orders.slice(0, shown)} selectedId={selectedId} onSelect={(id) => openPanel({ type: 'order', id })} />
                </> : <div className="overflow-x-auto">
                  <table className="w-full min-w-[960px] text-xs">
                    <thead className="sticky top-0 z-10 bg-black text-left text-[11px] uppercase tracking-wider text-gray-500">
                      <tr className="border-b border-white/10">
                        <th className="px-3 py-2 font-medium">Order</th><th className="px-3 py-2 font-medium">Date</th><th className="px-3 py-2 font-medium">Customer</th>
                        <th className="px-3 py-2 font-medium">Items</th><th className="px-3 py-2 font-medium">Status · Shipping</th><th className="px-3 py-2 font-medium">Payment</th>
                        <th className="px-3 py-2 text-right font-medium">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {orders.slice(0, shown).map((order) => (
                        <tr key={order.id} aria-selected={selectedId === order.id} tabIndex={0}
                          className={`cursor-pointer outline-none transition focus-visible:bg-white/[0.06] ${selectedId === order.id ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'}`}
                          onClick={() => openPanel({ type: 'order', id: order.id })} onKeyDown={(event) => { if (event.key === 'Enter') openPanel({ type: 'order', id: order.id }); }}>
                          <td className="px-3 py-2.5">
                            <span className="block font-mono font-medium text-gray-100">{order.reference}</span>
                            {order.channel && <span className="block text-[11px] text-gray-500">{order.channel}</span>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-gray-400">{rowDate(order.placedAt)}</td>
                          <td className="max-w-[220px] px-3 py-2.5">
                            {customerKey(order)
                              ? <button type="button" title="Open the customer" className="block max-w-full truncate text-left text-gray-200 hover:underline"
                                onClick={(event) => { event.stopPropagation(); openPanel({ type: 'customer', key: customerKey(order) }); }}>{order.customerName || order.customerEmail}</button>
                              : <span className="block truncate text-gray-200">—</span>}
                            {order.customerName && order.customerEmail && <span className="block truncate text-[11px] text-gray-500">{order.customerEmail}</span>}
                          </td>
                          <td className="max-w-[300px] px-3 py-2">
                            <ItemsSummary preview={order.lines.slice(0, 5)} lineCount={order.lineCount} itemCount={order.itemCount} />
                          </td>
                          <td className="px-3 py-2">
                            <StatusPill status={order.status} />
                            {order.shippingMethod && <span className="mt-1 block max-w-[160px] truncate text-[11px] text-gray-500" title={order.shippingMethod}>{order.shippingMethod}</span>}
                          </td>
                          <td className="px-3 py-2">
                            <PaymentPill status={order.paymentStatus} />
                            {order.paymentMethod && <span className="mt-1 block max-w-[160px] truncate text-[11px] text-gray-500" title={order.paymentMethod}>{order.paymentMethod}</span>}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-gray-100">{money(order.total, order.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>}
                  {pager}
              </>)}
            </div>}
            </ScrollArea>
          </section>

          {top && <aside aria-label="Details" className="flex min-h-0 min-w-0 flex-col overflow-hidden border-t border-white/10 bg-black lg:w-[min(50%,42rem)] lg:shrink-0 lg:border-l lg:border-t-0">
            <div key={`${panel.length}:${JSON.stringify(top.entry)}`} className={`panel-nav-${panelMotion} flex min-h-0 min-w-0 flex-1 flex-col`}>
              {'order' in top ? top.order
                ? <OrderDetail key={top.order.id} order={top.order} back={back} onClose={closePanel}
                    onOpenCustomer={() => openPanel({ type: 'customer', key: customerKey(top.order!) }, 'panel')}
                    onOpenProduct={catalog ? (line) => openPanel({ type: 'product', line: { sku: line.sku, name: line.name } }, 'panel') : undefined} />
                : <PanelMessage back={back} onClose={closePanel} title="This order is no longer in the feed." />
              : 'customer' in top ? top.customer
                ? <CustomerDetail key={top.customer.key} customer={top.customer} orders={ordersOfCustomer(all, top.customer.key)} currency={currency} back={back} onClose={closePanel}
                    onOpenOrder={(order) => openPanel({ type: 'order', id: order.id }, 'panel')}
                    onOpenProduct={catalog ? (line) => openPanel({ type: 'product', line: { sku: line.sku, name: line.name } }, 'panel') : undefined}
                    onFilterOrders={() => showCustomer(top.customer!.key, top.customer!.name || top.customer!.email)} />
                : <PanelMessage back={back} onClose={closePanel} title="This customer is no longer in the feed." />
              : top.product
                ? <ProductDetail key={top.product.id} product={top.product} sales={productSales.get(top.product.id)} range={range} currency={currency} graphId={catalog.slice(0, catalog.indexOf(':'))}
                    back={back} onClose={closePanel} onOpenGraph={(graphId) => navigate(`/graph/${encodeURIComponent(graphId)}`)}
                    onOpenOrder={(order) => openPanel({ type: 'order', id: order.id }, 'panel')} />
                : <PanelMessage back={back} onClose={closePanel}
                    title={catalogError ? catalogError : top.product === undefined ? 'Reading the catalog…' : 'No product of the catalog matches this line.'}
                    description={top.product === null ? 'Lines are matched by SKU, else by name.' : undefined} pending={top.product === undefined && !catalogError} />}
            </div>
          </aside>}
        </div>}
      </main>
    </div>
  );
}

/** The panel when what it should show is missing (gone from the feed, not in the catalog) or still loading. */
function PanelMessage({ title, description, pending, back, onClose }: { title: string; description?: string; pending?: boolean; back?: { label: string; onBack: () => void }; onClose: () => void }) {
  return <div className="px-5 pb-6 pt-4">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">{back && <PanelBack {...back} />}</div>
      <Button variant="secondary" aria-label="Close panel" onClick={onClose}><HiOutlineXMark className="h-4 w-4" /></Button>
    </div>
    <div role="status" className="flex min-h-[20vh] flex-col items-center justify-center gap-1 text-center text-sm text-gray-400">
      <span className="inline-flex items-center gap-2">{pending && <HiOutlineArrowPath className="h-4 w-4 animate-spin" />}{title}</span>
      {description && <span className="text-xs text-gray-500">{description}</span>}
    </div>
  </div>;
}
