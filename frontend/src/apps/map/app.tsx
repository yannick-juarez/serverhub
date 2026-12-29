import { IoMap } from 'react-icons/io5';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'map',
  to: '/map',
  routes: ['/map', '/map/:lat/:lng/:zoom'],
  icon: <IoMap className="h-4 w-4" />,
  label: 'Map',
  title: 'MAP',
  menus: [],
  isInternal: true,
  showInFooter: false,
  showInSideDock: false,
  color: {
    border: 'border-orange-500/70',
    background: 'bg-orange-500/40',
    hover: { border: 'hover:border-orange-400/30', background: 'hover:bg-orange-400/30' },
    idle: { border: 'border-orange-500/20', background: 'bg-orange-500/10' },
  },
  requiresAuth: true,
  order: 70,
};
