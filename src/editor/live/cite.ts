import type { Node as PMNode } from 'prosemirror-model';
import { collectCiteText } from '../headings.js';

/** Nearly every cite is under 30 characters ("Smith 24"). */
const MAX_CITE = 100;

/** An edit keeps every card it didn't touch, so only that one is read again. */
const known = new WeakMap<PMNode, string>();

/**
 * A card's cite, for another app. The nav pane shows everything in the card
 * that has the cite style, and people give that style to evidence too, so
 * this stops at the first cite paragraph and at a length: card text must not
 * go out as a cite.
 */
export function shortCite(card: PMNode): string {
  let cite = known.get(card);
  if (cite === undefined) {
    cite = '';
    for (let i = 1; i < card.childCount && !cite; i++) cite = collectCiteText(card.child(i)).trim();
    if (cite.length > MAX_CITE) cite = `${cite.slice(0, MAX_CITE).trimEnd()}…`;
    known.set(card, cite);
  }
  return cite;
}
