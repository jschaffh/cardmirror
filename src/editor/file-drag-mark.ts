/**
 * The CardMirror mark in the status bar's bottom-right corner: a drag
 * handle for the focused document's file. Drag it into Slack, Mail,
 * Teams, Finder or Explorer and the OS receives the saved file — the
 * cross-platform counterpart of the macOS title-bar proxy icon (which
 * Windows and Linux lack). A click reveals the file in the file manager.
 *
 * Desktop only: the web build has no file paths, so the mark stays
 * hidden there (and on a packaged shell too old to start a native drag).
 * Dimmed while the focused doc has no file on disk — untitled, a
 * recovered draft, the home screen — because what travels is the file
 * as saved.
 *
 * The drag itself is Electron's `webContents.startDrag`, which must be
 * triggered from the renderer's own `dragstart` (see `host:drag-file-out`
 * in main.ts); the mark image doubles as the drag icon (Windows insists
 * on one).
 */

import { APP_NAME } from './fork-build.js';

/** The folder from the CardMirror Live app icon
 *  (apps/desktop/build/icon.png), cropped to its own bounds and scaled
 *  to 48px: the status-bar glyph and the drag icon. */
export const FILE_MARK_DATA_URL =
  'data:image/png;base64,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';

export interface FileDragHost {
  /** False on a packaged shell whose preload predates the drag surface. */
  canDragFileOut(): boolean;
  dragFileOut(path: string, iconDataUrl: string): void;
  showItemInFolder?(path: string): Promise<void>;
}

export interface FileDragMarkState {
  hidden: boolean;
  /** Shown but dimmed and inert: no file on disk to hand out. */
  inert: boolean;
  title: string;
}

export const DRAG_TITLE = 'Drag to share this file · Click to show it in its folder';
export const INERT_TITLE = 'Save the document to share its file from here';

/** Pure: what the mark should show for a host + the focused doc's handle
 *  (the absolute path on desktop; null when there is no file). */
export function fileDragMarkState(host: FileDragHost | null, handle: unknown): FileDragMarkState {
  if (!host || !host.canDragFileOut()) return { hidden: true, inert: true, title: '' };
  const path = typeof handle === 'string' && handle.length > 0 ? handle : null;
  return path
    ? { hidden: false, inert: false, title: DRAG_TITLE }
    : { hidden: false, inert: true, title: INERT_TITLE };
}

/** Wire the mark element. Returns the sync function the window-title
 *  path calls with the focused doc's handle on every identity change. */
export function installFileDragMark(
  el: HTMLElement,
  getHost: () => FileDragHost | null,
): (handle: unknown) => void {
  let currentPath: string | null = null;
  el.style.backgroundImage = `url("${FILE_MARK_DATA_URL}")`;
  el.draggable = true;
  el.addEventListener('dragstart', (e) => {
    // Electron: cancel the DOM drag and start the native one from here.
    e.preventDefault();
    const host = getHost();
    if (!host || !currentPath) return;
    host.dragFileOut(currentPath, FILE_MARK_DATA_URL);
  });
  el.addEventListener('click', () => {
    const host = getHost();
    if (!host || !currentPath) return;
    void host.showItemInFolder?.(currentPath);
  });
  return (handle: unknown): void => {
    const state = fileDragMarkState(getHost(), handle);
    currentPath = state.hidden || state.inert ? null : (handle as string);
    el.hidden = state.hidden;
    if (state.inert) el.dataset['inert'] = 'true';
    else delete el.dataset['inert'];
    el.title = state.title;
    el.setAttribute('aria-label', state.title || APP_NAME);
    el.setAttribute('aria-disabled', state.inert ? 'true' : 'false');
  };
}
