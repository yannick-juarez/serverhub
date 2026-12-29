import { BiSolidMessageError } from 'react-icons/bi';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'situations',
  to: '/situations',
  icon: <BiSolidMessageError className="h-4 w-4" />,
  label: 'Situations',
  title: 'SITUATIONS',
  description: 'Follow ongoing cases and dossiers',
  menus: [],
  showInFooter: true,
  showInSideDock: true,
  color: {
    border: 'border-red-500/70',
    background: 'bg-red-500/40',
    hover: { border: 'hover:border-red-400/30', background: 'hover:bg-red-400/30' },
    idle: { border: 'border-red-500/20', background: 'bg-red-500/10' },
  },
  requiresAuth: true,
  order: 40,
};
