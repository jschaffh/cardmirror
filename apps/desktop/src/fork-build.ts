/**
 * CardMirror Live is a fork of CardMirror. A normal CardMirror release
 * would replace it, so this build never looks for, downloads or installs
 * one. Take new versions by merging upstream and building again.
 *
 * The renderer has its own copy (src/editor/fork-build.ts), since the
 * two are compiled separately; tests/desktop/fork-identity.test.ts holds
 * them together.
 */
export const UPDATES_ENABLED: boolean = false;

/** The name this build shows for itself. Not `app.setName`: that would
 *  move the data folder the two versions share. */
export const APP_NAME = 'CardMirror Live';
