/** The theme effect must never cost typing or scrolling anything, which
 *  comes down to what its CSS animates. See the block's own comment. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(resolve(__dirname, '../../src/editor/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

function keyframes(): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of css.matchAll(/@keyframes\s+(pmd-fx-[\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) out.set(m[1]!, m[2]!);
  return out;
}

/** Declarations of every rule that styles something inside `.pmd-fx`. */
function layerRules(): [selector: string, body: string][] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map((m): [string, string] => [m[1]!.trim(), m[2]!])
    .filter(([selector]) => /\.pmd-fx\b/.test(selector));
}

describe('theme effect stylesheet', () => {
  it('animates transform and opacity only', () => {
    const frames = keyframes();
    expect(frames.size).toBeGreaterThanOrEqual(5);
    for (const [name, body] of frames) {
      const props = [...body.matchAll(/([\w-]+)\s*:/g)].map((m) => m[1]);
      expect(props.length, name).toBeGreaterThan(0);
      for (const prop of props) expect(['transform', 'opacity'], name).toContain(prop);
      expect(body, name).not.toContain('var(');
    }
  });

  it('every effect animation it names exists', () => {
    const frames = keyframes();
    const used = new Set(layerRules().flatMap(([, body]) => body.match(/pmd-fx-(?:slide|breathe|comet|drift-\w+)\b/g) ?? []));
    expect(used.size).toBeGreaterThanOrEqual(5);
    for (const name of used) expect(frames.has(name), name).toBe(true);
  });

  it('puts nothing on a layer that is worked out again every frame', () => {
    const rules = layerRules();
    expect(rules.length).toBeGreaterThan(10);
    for (const [selector, body] of rules) {
      expect(body, selector).not.toMatch(/(?:^|[\s;])(?:-webkit-)?(?:filter|backdrop-filter|mask[\w-]*|mix-blend-mode|background-attachment)\s*:/);
    }
  });

  it('can be held still, and takes no clicks', () => {
    const rules = new Map(layerRules());
    expect(rules.get('.pmd-fx[data-hold] i')).toContain('animation-play-state: paused');
    expect(rules.get('.pmd-fx')).toContain('pointer-events: none');
  });
});
