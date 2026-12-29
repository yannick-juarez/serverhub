import { HiEnvelope } from 'react-icons/hi2';
import type { AppManifest } from '../types';

export const app: AppManifest = {
  id: 'mail',
  to: '/mail',
  icon: <HiEnvelope className="h-4 w-4" />,
  label: 'Mail',
  title: 'MAIL',
  description: 'Read and answer shared mailboxes',
  menus: [],
  showInFooter: false,
  showInSideDock: true,
  requiresAuth: true,
  order: 44,
  color: {
    border: 'border-sky-500/70',
    background: 'bg-sky-500/40',
    hover: { border: 'hover:border-sky-400/30', background: 'hover:bg-sky-400/30' },
    idle: { border: 'border-sky-500/20', background: 'bg-sky-500/10' },
  },
};
