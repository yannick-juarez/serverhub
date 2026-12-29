import { HiOutlinePencilSquare } from 'react-icons/hi2';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'notes', to: '/notes', icon: <HiOutlinePencilSquare className="h-4 w-4" />,
  label: 'Notepad', title: 'NOTEPAD', description: 'Documents on paper pages, with PDF and Word export, notes and diagrams', menus: [], showInFooter: false,
  showInSideDock: true, requiresAuth: true, order: 48,
  color: {
    border: 'border-yellow-500/70', background: 'bg-yellow-600/40',
    hover: { border: 'hover:border-yellow-400/30', background: 'hover:bg-yellow-500/30' },
    idle: { border: 'border-yellow-500/20', background: 'bg-yellow-600/10' },
  },
};
