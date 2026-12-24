/** Whether this build updates itself. See apps/desktop/src/fork-build.ts. */
export const UPDATES_ENABLED: boolean = false;

/** The name this build shows for itself: window titles, the home screen,
 *  the welcome texts. File metadata, the relay and the bridge keep
 *  saying `CardMirror`: other programs look for that. */
export const APP_NAME = 'CardMirror Live';

/** A window title without the app's name at its end, or '' when the
 *  name is all there is. Takes the normal CardMirror's name too. */
export function withoutAppName(title: string): string {
  return title.replace(/(?:^|\s+[—-]\s+)CardMirror(?: Live)?\s*$/, '').trim();
}
