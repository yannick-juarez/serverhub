import { FaGlobe } from 'react-icons/fa';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'globe', heavy: true, to: '/globe', icon: <FaGlobe className="h-4 w-4" />, label: 'Globe', title: 'GLOBE', description: 'Events, tracks and layers on a 3D globe',
  menus: [], showInSideDock: true, requiresAuth: true, order: 75,
  color: { border: 'border-cyan-500/70', background: 'bg-cyan-500/40', hover: { border: 'hover:border-cyan-400/30', background: 'hover:bg-cyan-400/30' }, idle: { border: 'border-cyan-500/20', background: 'bg-cyan-500/10' } },
};
