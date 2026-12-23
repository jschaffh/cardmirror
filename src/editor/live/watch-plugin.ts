/**
 * Tells the live bridge when a doc changed, and how long it has been still.
 *
 * Runs on every keystroke in every pane, so it only notes the time. The work
 * of listing the lines waits for a pause, and for someone to be watching.
 */

import { Plugin } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { isLocked } from './apply.js';

const changedAt = new WeakMap<EditorView, number>();
let listener: (() => void) | null = null;

/** When `view`'s doc last changed, or 0. */
export const lastChange = (view: EditorView): number => changedAt.get(view) ?? 0;

/** Called after any change to any doc in this window. */
export function onLiveChange(fn: (() => void) | null): void {
  listener = fn;
}

export const liveWatchPlugin = new Plugin({
  view: (mounted) => {
    let locked = isLocked(mounted);
    return {
      update(view, prev) {
        const was = locked;
        locked = isLocked(view);
        if (view.state.doc === prev.doc && locked === was) return;
        changedAt.set(view, Date.now());
        listener?.();
      },
    };
  },
});
