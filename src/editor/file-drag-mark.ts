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

/** The CardMirror Live folder in orange, without the app icon's
 *  lightning bolt: background transparent, cropped to its own bounds,
 *  48px. The status-bar glyph and the drag icon. */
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
    el.setAttribute('aria-label', state.title || 'CardMirror');
    el.setAttribute('aria-disabled', state.inert ? 'true' : 'false');
  };
}
