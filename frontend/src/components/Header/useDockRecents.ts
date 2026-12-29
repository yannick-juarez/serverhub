import { useEffect, useSyncExternalStore } from 'react';
import type { FilePickerProps } from '../../ui/FilePicker';
import {
  clearDockOpenRequest,
  getDockOpenRequest,
  pickerRecentFiles,
  saveDockRecents,
  subscribeDockOpenRequest,
} from '../../core/applications/dockRecents';

/**
 * Links the open app's file picker to the dock: keeps the dock's copy of its recent files up to date, and opens the
 * file chosen in the dock's context menu once the picker lists it.
 */
export function useDockRecents(appId: string | undefined, environmentId: string | null | undefined, picker: FilePickerProps | undefined): void {
  useEffect(() => {
    if (!appId || !picker || picker.loading || !picker.items.length) return;
    saveDockRecents(environmentId, appId, pickerRecentFiles(picker));
  }, [appId, environmentId, picker]);

  const request = useSyncExternalStore(subscribeDockOpenRequest, getDockOpenRequest);

  useEffect(() => {
    if (!request || !appId || request.appId !== appId || !picker || picker.disabled) return;
    if (!picker.items.some((item) => item.id === request.fileId)) return;
    clearDockOpenRequest();
    if (picker.selected.length === 1 && picker.selected[0] === request.fileId) return;
    picker.onSelect(request.fileId, { additive: false });
  }, [request, appId, picker]);
}
