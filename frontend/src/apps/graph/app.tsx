import { RiNodeTree } from 'react-icons/ri';
import type { AppManifest } from '../types';

// Blueprint-style data pipelines: sources → queries → transforms → bindings → outputs synced into other apps.
// The former entity/UML Graph app lives on as Notes Graph (apps/notes-graph).
export const app: AppManifest = {
  id: 'graph', to: '/graph', routes: ['/graph', '/graph/:graphId'],
  icon: <RiNodeTree className="h-4 w-4" />, label: 'Graph', title: 'GRAPH', description: 'Data pipelines between sources and apps',
  menus: [], showInSideDock: true, requiresAuth: true, order: 36,
  color: {
    border: 'border-violet-500/70', background: 'bg-violet-500/40',
    hover: { border: 'hover:border-violet-400/30', background: 'hover:bg-violet-400/30' },
    idle: { border: 'border-violet-500/20', background: 'bg-violet-500/10' },
  },
};
