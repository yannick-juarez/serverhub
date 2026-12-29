import { createContext, useContext, useLayoutEffect, type Dispatch, type SetStateAction } from 'react';
import type { MenuConfig } from '../../menus/MenuConfig';
import type { FilePickerProps } from '../../ui/FilePicker';
import type { HistoryPickerProps } from '../../core/history/HistoryPicker';
import type { SharePickerProps } from '../../core/sharing/SharePicker';

export interface AppHeaderConfig {
  /** Omitted: the app's static menus. */
  menus?: MenuConfig[];
  status?: { tone: 'idle' | 'pending' | 'success' | 'error'; text: string };
  selection?: {
    label: string;
    value: string | null;
    placeholder: string;
    disabled: boolean;
    options: Array<{ value: string; label: string; detail: string }>;
    onChange: (value: string) => void;
  };
  /** File picker shown at the centre of the bar: the file the app has open, and a dropdown to switch to another. */
  picker?: FilePickerProps;
  /** State of the open file (Saved, Saving…, Unsaved changes), at the left of the picker, which stays centred. */
  fileStatus?: { tone: 'idle' | 'pending' | 'success' | 'warning' | 'error'; text: string };
  /** The open file, when its changes are kept: its status then opens who did what. Leave out when no file is open. */
  history?: HistoryPickerProps;
  /** The open file, when it can be shared: who has access, at the right of the picker. Leave out when no file is open. */
  share?: SharePickerProps;
}

export const AppHeaderContext = createContext<AppHeaderConfig | null>(null);
export const AppHeaderSetterContext = createContext<Dispatch<SetStateAction<AppHeaderConfig | null>> | null>(null);

export function useAppHeader(config: AppHeaderConfig): void {
  const setHeader = useContext(AppHeaderSetterContext);
  useLayoutEffect(() => {
    if (!setHeader) throw new Error('useAppHeader requires AppHeaderProvider.');
    setHeader(config);
    return () => setHeader(null);
  }, [config, setHeader]);
}
