import { HiOutlineCircleStack } from 'react-icons/hi2';
import type { AppManifest } from '../types';

/** Native, like Files and Graph: they read what is connected here. */
export const app: AppManifest = {
  id: 'sources', to: '/sources',
  icon: <HiOutlineCircleStack className="h-4 w-4" />, label: 'Sources', title: 'SOURCES',
  description: 'Databases, stores, mailboxes, servers and APIs the apps read',
  menus: [], showInSideDock: true, requiresAuth: true, order: 37,
  color: {
    border: 'border-orange-500/70', background: 'bg-orange-500/40',
    hover: { border: 'hover:border-orange-400/30', background: 'hover:bg-orange-400/30' },
    idle: { border: 'border-orange-500/20', background: 'bg-orange-500/10' },
  },
};
