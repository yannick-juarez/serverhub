import { LuTable2 } from 'react-icons/lu';
import type { AppManifest } from '../types';

// Opens tabular data: database connections, CSV files and Excel workbooks.
// Formerly the Database app: /database URLs redirect here (App.tsx) and environments that allow 'database' allow 'table'.
export const app: AppManifest = {
  id: 'table',
  to: '/table',
  routes: ['/table', '/table/file/:fileId', '/table/:sourceId'],
  icon: <LuTable2 className="h-4 w-4" />,
  label: 'Table',
  title: 'TABLE',
  description: 'Query and edit databases and sheets',
  menus: [],
  showInFooter: false,
  showInSideDock: true,
  color: {
    border: 'border-yellow-500/70',
    background: 'bg-yellow-500/40',
    hover: { border: 'hover:border-yellow-400/30', background: 'hover:bg-yellow-400/30' },
    idle: { border: 'border-yellow-500/20', background: 'bg-yellow-500/10' },
  },
  requiresAuth: true,
  order: 30,
};
