import type { ReactNode } from 'react';
import { HiOutlineShoppingBag } from 'react-icons/hi2';
import { LuDatabase, LuSheet, LuWorkflow } from 'react-icons/lu';
import { SiPrestashop, SiShopify } from 'react-icons/si';
import type { GraphSummary } from '../../api/graphs';
import type { PrestashopStore } from '../../api/prestashop';
import type { ShopifyStore } from '../../api/shopify';
import Button from '../../ui/Button';

export type MerchantSources = { stores: ShopifyStore[]; prestashop: PrestashopStore[]; graphs: GraphSummary[] };

function Choice({ icon, title, description, action }: { icon: ReactNode; title: string; description: string; action: ReactNode }) {
  return <div className="flex min-w-0 items-center gap-3 rounded-xl border border-white/10 bg-gradient-to-b from-white/[0.05] to-black/40 p-4">
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-lg">{icon}</div>
    <div className="min-w-0 flex-1">
      <h3 className="truncate text-sm font-semibold text-gray-100">{title}</h3>
      <p className="text-xs text-gray-400">{description}</p>
    </div>
    <div className="shrink-0">{action}</div>
  </div>;
}

/**
 * Shown instead of the dashboard while the environment has no order feed: either no merchant source is
 * connected yet, or sources exist but no graph reads their orders. Each case says what is missing and how to fix it.
 */
export default function OrdersOnboarding({ sources, graphAvailable, canManage, onNavigate }: {
  sources: MerchantSources; graphAvailable: boolean; canManage: boolean; onNavigate: (to: string) => void;
}) {
  const { stores, prestashop, graphs } = sources;
  const hasSources = stores.length > 0 || prestashop.length > 0 || graphs.length > 0;
  const authorized = stores.filter((store) => store.authorized);
  const template = (id: string) => onNavigate(`/graph?template=${encodeURIComponent(id)}`);

  return <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-10">
    <div className="text-center">
      <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-pink-500/10 text-2xl text-pink-300"><HiOutlineShoppingBag /></div>
      <h2 className="text-lg font-semibold text-white">{hasSources ? 'No order feed yet' : 'No merchant source available'}</h2>
      <p className="mx-auto mt-1 max-w-xl text-sm text-gray-400">
        {hasSources
          ? 'A shop is connected: create its order feed in Graph, it opens here live, read from the shop (nothing copied).'
          : 'Orders come from a shop (Shopify, PrestaShop…), a database table or a CSV file, connected through Sources and read live through a graph. Nothing is connected in this environment yet.'}
      </p>
    </div>

    {hasSources && <section aria-label="Connected sources" className="space-y-2">
      {graphs.map((graph) => <Choice key={graph.id} icon={<LuWorkflow className="text-pink-300" />} title={graph.name}
        description="Live order feed · open it in Orders from its output"
        action={<Button size="sm" onClick={() => onNavigate(`/graph/${graph.id}`)}>Open graph</Button>} />)}
      {!graphs.length && authorized.map((store) => <Choice key={store.id} icon={<SiShopify className="text-lime-300" />} title={store.name}
        description={`${store.shop} · connected, no order feed yet`}
        action={graphAvailable ? <Button size="sm" onClick={() => template('orders-shopify')}>Create the feed</Button> : null} />)}
      {!graphs.length && prestashop.map((store) => <Choice key={store.id} icon={<SiPrestashop className="text-cyan-300" />} title={store.name}
        description={`${store.mode === 'database' ? 'Database' : 'Webservice'} · connected, no order feed yet`}
        action={graphAvailable ? <Button size="sm" onClick={() => template('orders-prestashop')}>Create the feed</Button> : null} />)}
      {stores.filter((store) => !store.authorized).map((store) => <Choice key={store.id} icon={<SiShopify className="text-amber-300" />} title={store.name}
        description={store.awaitingInstall ? "waiting for the app to be installed from Shopify" : `${store.shop} · waiting for the merchant's approval`}
        action={<Button size="sm" variant="secondary" onClick={() => onNavigate('/sources')}>Open Sources</Button>} />)}
    </section>}

    {(!hasSources || !graphs.length) && <section aria-label="Connect a source" className="space-y-2">
      {hasSources && <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-500">Or connect another source</h3>}
      {!stores.length && <Choice icon={<SiShopify className="text-lime-300" />} title="Shopify"
        description={canManage ? 'Connect a store with the client ID and secret of your Shopify app.' : 'An environment administrator connects the store in Sources.'}
        action={<Button size="sm" disabled={!canManage} onClick={() => onNavigate('/sources?add=shopify')}>Connect a store</Button>} />}
      {!prestashop.length && <Choice icon={<SiPrestashop className="text-cyan-300" />} title="PrestaShop"
        description={canManage ? 'Read the shop straight from its database (fastest, the site folder is enough on this server) or through its Webservice.' : 'An environment administrator connects the store in Sources.'}
        action={<Button size="sm" disabled={!canManage} variant={stores.length ? 'primary' : 'secondary'} onClick={() => onNavigate('/sources?add=prestashop')}>Connect a store</Button>} />}
      {graphAvailable && <>
        <Choice icon={<LuDatabase className="text-cyan-300" />} title="Any SQL database"
          description="Read a database (MySQL / PostgreSQL connection from Sources) and bind its columns to orders in a graph."
          action={<Button size="sm" variant="secondary" onClick={() => template('orders-sql')}>Use the template</Button>} />
        <Choice icon={<LuSheet className="text-emerald-300" />} title="A table or a CSV export"
          description="Bind any table (CSV file, HTTP API, query) to orders in a graph."
          action={<Button size="sm" variant="secondary" onClick={() => onNavigate('/graph')}>Open Graph</Button>} />
      </>}
    </section>}

  </div>;
}
