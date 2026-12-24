/** The name this build shows, and reading window titles that carry it. */
import { describe, expect, it } from 'vitest';
import { APP_NAME, withoutAppName } from '../../src/editor/fork-build.js';

describe('withoutAppName', () => {
  it('takes off this name and the normal CardMirror name', () => {
    expect(withoutAppName(`Warming.cmir — ${APP_NAME}`)).toBe('Warming.cmir');
    expect(withoutAppName('Warming.cmir — CardMirror')).toBe('Warming.cmir');
    expect(withoutAppName(`A.cmir · B.cmir — ${APP_NAME}`)).toBe('A.cmir · B.cmir');
  });
  it('is empty when the name is all there is', () => {
    expect(withoutAppName(APP_NAME)).toBe('');
    expect(withoutAppName('CardMirror')).toBe('');
  });
  it('leaves a document named after the app alone', () => {
    expect(withoutAppName(`Notes on CardMirror — ${APP_NAME}`)).toBe('Notes on CardMirror');
    expect(withoutAppName('Notes on CardMirror')).toBe('Notes on CardMirror');
  });
});
