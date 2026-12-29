import { HiUserGroup } from 'react-icons/hi2';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'contacts', to: '/contacts', icon: <HiUserGroup className="h-4 w-4" />,
  label: 'Contacts', title: 'CONTACTS', description: 'People and companies, with their details', menus: [], showInFooter: false,
  showInSideDock: true, requiresAuth: true, order: 47,
  color: {
    border: 'border-amber-700/70', background: 'bg-amber-800/40',
    hover: { border: 'hover:border-amber-600/30', background: 'hover:bg-amber-700/30' },
    idle: { border: 'border-amber-700/20', background: 'bg-amber-800/10' },
  },
};
