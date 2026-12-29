import { app, clipboard, Menu, shell, type ContextMenuParams, type MenuItemConstructorOptions, type WebContents } from 'electron';
import { isExternalUrl } from './links';
import type { Strings } from './strings';

export type Actions = {
  back(): void; forward(): void; home(): void; reload(): void; hardReload(): void;
  zoom(change: number | null): void; devtools(): void; openInBrowser(): void;
};

/**
 * On Windows and Linux this menu opens from the button of the title bar; its shortcuts work either way.
 * Ctrl+N, Ctrl+I, Ctrl+O, Ctrl+K, Ctrl+U and Ctrl+. belong to the platform's apps: never use them here.
 */
export function buildMenu(strings: Strings, actions: Actions): Menu {
  const mac = process.platform === 'darwin';
  const separator: MenuItemConstructorOptions = { type: 'separator' };
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{
      label: app.name,
      submenu: [
        { role: 'about', label: strings.about }, separator,
        { role: 'services', label: strings.services }, separator,
        { role: 'hide', label: strings.hide }, { role: 'hideOthers', label: strings.hideOthers }, { role: 'unhide', label: strings.showAll }, separator,
        { role: 'quit', label: strings.quit },
      ],
    } satisfies MenuItemConstructorOptions] : []),
    {
      label: strings.file,
      submenu: [
        { label: strings.openInBrowser, click: actions.openInBrowser },
        { label: strings.downloads, click: () => void shell.openPath(app.getPath('downloads')) },
        separator,
        { role: 'close', label: strings.close },
        ...(mac ? [] : [{ role: 'quit', label: strings.quit, accelerator: 'Ctrl+Q' } satisfies MenuItemConstructorOptions]),
      ],
    },
    {
      label: strings.edit,
      submenu: [
        { role: 'undo', label: strings.undo }, { role: 'redo', label: strings.redo }, separator,
        { role: 'cut', label: strings.cut }, { role: 'copy', label: strings.copy }, { role: 'paste', label: strings.paste },
        { role: 'pasteAndMatchStyle', label: strings.pastePlain }, { role: 'selectAll', label: strings.selectAll },
      ],
    },
    {
      label: strings.view,
      submenu: [
        { label: strings.reload, accelerator: 'CmdOrCtrl+R', click: actions.reload },
        { label: strings.hardReload, accelerator: 'CmdOrCtrl+Shift+R', click: actions.hardReload },
        { label: strings.reload, accelerator: 'F5', visible: false, acceleratorWorksWhenHidden: true, click: actions.reload },
        separator,
        { label: strings.zoomReset, accelerator: 'CmdOrCtrl+0', click: () => actions.zoom(null) },
        { label: strings.zoomIn, accelerator: 'CmdOrCtrl+Plus', click: () => actions.zoom(0.5) },
        // The same key without Shift, and the number pad.
        ...['CmdOrCtrl+=', 'CmdOrCtrl+numadd'].map((accelerator): MenuItemConstructorOptions =>
          ({ label: strings.zoomIn, accelerator, visible: false, acceleratorWorksWhenHidden: true, click: () => actions.zoom(0.5) })),
        { label: strings.zoomOut, accelerator: 'CmdOrCtrl+-', click: () => actions.zoom(-0.5) },
        { label: strings.zoomOut, accelerator: 'CmdOrCtrl+numsub', visible: false, acceleratorWorksWhenHidden: true, click: () => actions.zoom(-0.5) },
        separator,
        { role: 'togglefullscreen', label: strings.fullscreen },
        { label: strings.devtools, accelerator: mac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', click: actions.devtools },
      ],
    },
    {
      label: strings.go,
      submenu: [
        { label: strings.back, accelerator: mac ? 'Cmd+[' : 'Alt+Left', click: actions.back },
        { label: strings.forward, accelerator: mac ? 'Cmd+]' : 'Alt+Right', click: actions.forward },
        { label: strings.home, accelerator: mac ? 'Shift+Cmd+H' : 'Alt+Home', click: actions.home },
      ],
    },
    mac ? {
      label: strings.window,
      role: 'windowMenu',
      submenu: [{ role: 'minimize', label: strings.minimize }, { role: 'zoom', label: strings.zoom }, separator, { role: 'front', label: strings.front }],
    } : {
      label: strings.help,
      submenu: [{ role: 'about', label: strings.about }],
    },
  ];
  return Menu.buildFromTemplate(template);
}

/** Right-click, where the platform does not open a menu of its own. */
export function showContextMenu(contents: WebContents, params: ContextMenuParams, strings: Strings): void {
  const { frame, editFlags, linkURL, srcURL, mediaType, selectionText, misspelledWord } = params;
  const groups: MenuItemConstructorOptions[][] = [];
  if (misspelledWord) {
    groups.push([
      ...params.dictionarySuggestions.map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
      { label: strings.learn, click: () => void contents.session.addWordToSpellCheckerDictionary(misspelledWord) },
    ]);
  }
  if (isExternalUrl(linkURL)) {
    groups.push([
      { label: strings.openLink, click: () => void shell.openExternal(linkURL) },
      { label: strings.copyLink, click: () => clipboard.writeText(linkURL) },
    ]);
  }
  if (mediaType === 'image' && srcURL) {
    groups.push([
      { label: strings.copyImage, click: () => contents.copyImageAt(params.x, params.y) },
      { label: strings.saveImage, click: () => contents.downloadURL(srcURL) },
    ]);
  }
  if (params.isEditable) {
    groups.push([
      { role: 'cut', label: strings.cut, enabled: editFlags.canCut }, { role: 'copy', label: strings.copy, enabled: editFlags.canCopy },
      { role: 'paste', label: strings.paste, enabled: editFlags.canPaste }, { role: 'selectAll', label: strings.selectAll, enabled: editFlags.canSelectAll },
    ]);
  } else if (selectionText.trim()) {
    groups.push([{ role: 'copy', label: strings.copy }]);
  }
  if (!groups.length) return;
  Menu.buildFromTemplate(groups.flatMap((group, index) => (index ? [{ type: 'separator' as const }, ...group] : group)))
    // With its frame, macOS adds its own items to a field: AutoFill (passwords, contacts), Writing Tools, Services.
    .popup(frame && params.isEditable ? { frame } : {});
}
