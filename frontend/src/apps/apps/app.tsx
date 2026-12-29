import { HiOutlineSquares2X2 } from 'react-icons/hi2';
import type { AppManifest } from '../types';

/** Installed apps and the catalogue. Part of the shell: at the bottom of the dock, between the profile and Settings. */
export const app: AppManifest = {
  id: 'apps', to: '/apps', icon: <HiOutlineSquares2X2 className="h-4 w-4" />,
  label: 'Apps', title: 'APPS', menus: [], showInFooter: false,
  showInSideDock: false, isInternal: true, native: true, isBottomItem: true, requiresAuth: true, order: 9999,
  color: {
    border: 'border-white/30', background: 'bg-white/10',
    hover: { border: 'hover:border-white/20', background: 'hover:bg-white/10' },
    idle: { border: 'border-white/10', background: 'bg-transparent' },
  },
};
