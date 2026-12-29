import { FaSatellite } from 'react-icons/fa';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'sat',
  to: '/sat',
  icon: <FaSatellite className="h-4 w-4" />,
  label: 'Satellites',
  title: 'SATELLITES',
  menus: [],
  isInternal: true,
  showInFooter: false,
  showInSideDock: false,
  color: {
    border: 'border-blue-500/70',
    background: 'bg-blue-500/40',
    hover: { border: 'hover:border-blue-400/30', background: 'hover:bg-blue-400/30' },
    idle: { border: 'border-blue-500/20', background: 'bg-blue-500/10' },
  },
  requiresAuth: true,
  order: 71,
};
