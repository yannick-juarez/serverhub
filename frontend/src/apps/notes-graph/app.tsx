import { RiNodeTree } from 'react-icons/ri';
import type { AppManifest } from '../types';

// The former Graph app (entity cards and links), kept as the base of a future graph-style notes app.
// It keeps its original storage key (serverhub.graph.<environment>) so existing boards survive the rename.

export const app: AppManifest = {
  id: 'notes-graph', to: '/notes-graph', icon: <RiNodeTree className="h-4 w-4" />, label: 'Notes Graph', title: 'NOTES GRAPH', description: 'Diagrams and links between notes',
  menus: [], showInSideDock: true, requiresAuth: true, order: 73,
  color: { border: 'border-orange-500/70', background: 'bg-orange-500/40', hover: { border: 'hover:border-orange-400/30', background: 'hover:bg-orange-400/30' }, idle: { border: 'border-orange-500/20', background: 'bg-orange-500/10' } },
};
