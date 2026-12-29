import { HiVideoCamera } from 'react-icons/hi2';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'feeds', to: '/feeds', icon: <HiVideoCamera className="h-4 w-4" />, label: 'Feeds', title: 'FEEDS', description: 'Cameras and live video streams',
  menus: [], showInSideDock: true, requiresAuth: true, order: 73,
  color: { border: 'border-cyan-500/70', background: 'bg-cyan-500/40', hover: { border: 'hover:border-cyan-400/30', background: 'hover:bg-cyan-400/30' }, idle: { border: 'border-cyan-500/20', background: 'bg-cyan-500/10' } },
};
