import { HiShoppingBag } from 'react-icons/hi2';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'orders',
  to: '/orders',
  icon: <HiShoppingBag className="h-4 w-4" />,
  label: 'Orders',
  title: 'ORDERS',
  description: 'Orders from your shops or entered by hand',
  menus: [],
  showInFooter: false,
  showInSideDock: true,
  requiresAuth: true,
  order: 45,
  color: {
    border: 'border-pink-500/70',
    background: 'bg-pink-500/40',
    hover: { border: 'hover:border-pink-400/30', background: 'hover:bg-pink-400/30' },
    idle: { border: 'border-pink-500/20', background: 'bg-pink-500/10' },
  },
};
