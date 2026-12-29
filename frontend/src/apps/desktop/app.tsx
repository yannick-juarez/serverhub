import { HiOutlineComputerDesktop } from 'react-icons/hi2';
import type { AppManifest } from '../types';

/** The desktop is part of the shell rather than an app: it has its own dock entry, beside Apps and Search. */
export const app: AppManifest = {
  id: 'desktop', to: '/desktop', icon: <HiOutlineComputerDesktop className="h-4 w-4" />,
  label: 'Desktop', title: 'DESKTOP', menus: [], showInFooter: false,
  showInSideDock: false, isInternal: true, native: true, requiresAuth: true, order: 0,
  color: {
    border: 'border-white/30', background: 'bg-white/10',
    hover: { border: 'hover:border-white/20', background: 'hover:bg-white/10' },
    idle: { border: 'border-white/10', background: 'bg-transparent' },
  },
};
