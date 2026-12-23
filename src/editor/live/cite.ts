import type { Node as PMNode } from 'prosemirror-model';
import { collectCiteText } from '../headings.js';

/** Nearly every cite is under 30 characters ("Smith 24"). */
const MAX_CITE = 100;

/**
 * A card's cite, for another app. The nav pane shows everything in the card
 * that has the cite style, and people give that style to evidence too, so
 * this stops at the first cite paragraph and at a length: card text must not
 * go out as a cite.
 */
export function shortCite(card: PMNode): string {
  for (const node of card.content.content) {
    const cite = node.type.name === 'tag' ? '' : collectCiteText(node).trim();
    if (cite) return cite.length > MAX_CITE ? `${cite.slice(0, MAX_CITE).trimEnd()}…` : cite;
  }
  return '';
}
