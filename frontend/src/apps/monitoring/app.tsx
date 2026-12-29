import { FaServer } from 'react-icons/fa';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'monitoring',
  // A Settings sub-app ("Monitoring" in the Settings toolbar), out of the dock; /monitoring redirects here.
  to: '/settings/monitoring',
  icon: <FaServer className="h-4 w-4" />,
  label: 'Monitoring',
  title: 'MONITORING',
  description: 'Server health, services and logs',
  menus: [],
  showInFooter: false,
  showInSideDock: false,
  color: {
    border: 'border-green-500/70',
    background: 'bg-green-500/40',
    hover: { border: 'hover:border-green-400/30', background: 'hover:bg-green-400/30' },
    idle: { border: 'border-green-500/20', background: 'bg-green-500/10' },
  },
  requiresAuth: true,
  order: 20,
};
