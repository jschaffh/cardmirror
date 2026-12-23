// @vitest-environment jsdom
/** `files`, `outline`, and blocks from a file, over real HTTP calls, with the
 *  real file index and real .cmir and .docx files in a folder. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import * as os from 'node:os';
import * as path from 'node:path';
import { promises as fs } from 'node:fs';
import type { Node as PMNode } from 'prosemirror-model';
import { EditorState } from 'prosemirror-state';
import { EditorView } from 'prosemirror-view';
import { undo } from 'prosemirror-history';
import { ipcListeners, makeMockWindow, resetElectronStub } from '../desktop/_electron-stub.js';
import * as bridge from '../../apps/desktop/src/fast-paste-bridge.js';
import { createFileIndexCore, type FileIndexCore } from '../../apps/desktop/src/file-index-core.js';
import type { FileIndexClient } from '../../src/editor/file-search-client.js';
import { rewriteHeadingIds } from '../../src/editor/drag-controller.js';
import { extractFile } from '../../src/editor/file-search.js';
import { createFileShare } from '../../src/editor/live/files.js';
import { installLiveHost } from '../../src/editor/live/live-host.js';
import { liveWatchPlugin } from '../../src/editor/live/watch-plugin.js';
import { toggleManualPin } from '../../src/editor/pins-store.js';
import { PMD_READ_MODE_TOGGLE } from '../../src/editor/read-mode-plugin.js';
import { createSelfRefNode, flattenSelfRefsInSlice } from '../../src/editor/self-transclusion.js';
import { settings } from '../../src/editor/settings.js';
import { flattenZonesInSlice, idIndependentHash } from '../../src/editor/transclusion.js';
import { toDocx } from '../../src/export/index.js';
import { parseNative, serializeNative } from '../../src/native/index.js';
import { newHeadingId, schema } from '../../src/schema/index.js';
import { analytic, body, card, cite, doc, docPlugins, head, id, liveIds, para, shape, text, zone } from './_live-helpers.js';
import { memoryStorage } from './_storage.js';

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const picture = () => schema.nodes['image']!.create({ data: PIXEL, widthEmu: 9525, heightEmu: 9525 });

const neg = () =>
  doc(
    head('pocket', 1, 'Deterrence'),
    head('hat', 2, 'Link'),
    head('block', 3, 'Link---Signaling'),
    para('read this one first'),
    card(4, 'Arms sales signal resolve', cite('Smith 24'), body(text('secret evidence, '), text('the warrant', 'highlight', 'underline_mark'), picture())),
    analytic(5, 'Link is about signal'),
    card(6, 'Defensive arms signal too', cite('Jones 25'), body(text('more secret evidence'))),
    head('block', 7, 'Link---Uniqueness'),
    card(8, 'Resolve is high', cite('Lee 25'), body(text('last secret evidence'))),
  );

let root: string;
let view: EditorView;
let core: FileIndexCore;
let reads: string[];
let configured: number;
/** While set, a read has its bytes but does not finish. */
let held: Promise<void> | null;
let off: () => void;

function call(route: string, payload: object): Promise<any> {
  const { port, token } = bridge.getRunningEndpoint()!;
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: `/live/v1/${route}`, method: 'POST', headers: { connection: 'close', 'x-bridge-token': token, 'x-app-id': 'testapp' } },
      (res) => {
        let out = '';
        res.on('data', (c) => (out += c));
        res.on('end', () => {
          everything += out;
          resolve(JSON.parse(out));
        });
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(payload));
  });
}
/** Every answer sent in a test, tokens decoded too. */
let everything: string;
const decoded = () =>
  everything + [...everything.matchAll(/"cm\w+1\.([\w-]+)"/g)].map((m) => Buffer.from(m[1]!, 'base64url').toString()).join('\n');

async function put(name: string, d: PMNode, mtime?: number): Promise<string> {
  const p = path.join(root, name);
  await fs.mkdir(path.dirname(p), { recursive: true });
  await fs.writeFile(p, name.endsWith('.docx') ? await toDocx(d) : serializeNative(d));
  if (mtime !== undefined) await fs.utimes(p, mtime, mtime);
  return p;
}
const index = async () => {
  await core.refresh(settings.get('fileSearchRoots'));
};
const names = async (query = '') => (await call('files', { query })).files.map((f: any) => f.name);
const fileNamed = async (name: string) => (await call('files', { query: name })).files[0].file as string;
const linesOf = async (name: string) => (await call('outline', { file: await fileNamed(name) })).lines as any[];

let calls = 0;
const apply = (...changes: object[]) => call('apply', { doc: 'd-1', call: `c-${++calls}`, undo: true, changes });
const block = (ref: string, ids: number[], after: number | null = 90) => ({ do: 'insert', after: after === null ? null : id(after), ref, ids: ids.map(id) });

beforeEach(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cardmirror-live-share-'));
  root = path.join(dir, 'Debate');
  await fs.mkdir(root);
  vi.stubGlobal('localStorage', memoryStorage());
  settings.replaceAll({ fileSearchRoots: [root] });
  settings.set('externalFileSearch', true);
  everything = '';
  reads = [];
  configured = 0;
  held = null;

  resetElectronStub(dir);
  bridge.resetExternalConsentForTests();
  bridge.consentGateForTests().setState({ policy: 'ask', apps: { testapp: 'allow' } });
  core = createFileIndexCore({ dataDir: dir, onChanged: () => {}, revalidateDelayMs: 0 });
  view = new EditorView(document.createElement('div'), {
    state: EditorState.create({ doc: doc(head('hat', 90, 'Deterrence DA'), analytic(91, 'Last')), plugins: [...docPlugins(), liveWatchPlugin] }),
  });
  const win = makeMockWindow();
  let toRenderer: (req: unknown) => void = () => {};
  win.webContents.send = (channel, payload) => {
    if (channel === 'live:request') setTimeout(() => toRenderer(structuredClone(payload)), 0);
  };
  (window as any).electronAPI = {
    onLiveRequest: (h: any) => ((toRenderer = h), () => {}),
    sendLiveResult: (r: any) => setTimeout(() => (ipcListeners.get('live:result') ?? []).forEach((l) => l(null, structuredClone(r))), 0),
  };
  off = installLiveHost({
    viewForUid: (uid) => (uid === 'u1' ? view : null),
    docFor: () => ({ id: 'd-1', title: 'Speech 2NC.cmir' }),
    sessionFor: () => null,
    files: createFileShare({
      client: async () => ({ ...core, configure: (r: string[]) => (configured++, core.configure(r)) }) as unknown as FileIndexClient,
      stat: async (p) => fs.stat(p).then((s) => ({ mtimeMs: s.mtimeMs, size: s.size }), () => null),
      read: async (p) => {
        reads.push(path.relative(root, p));
        const wait = held;
        const bytes = await fs.readFile(p).catch(() => null);
        await wait;
        return bytes && { bytes: new Uint8Array(bytes), format: p.endsWith('.docx') ? 'docx' : 'cmir' };
      },
    }),
  });
  bridge.setDocDirectory({
    listDocs: () => [{ uid: 'u1', filename: 'Speech 2NC.cmir', windowId: win.id }],
    ownerWindow: () => win as never,
    speechUid: () => 'u1',
  });
  await bridge.startFastPasteBridge();
});
afterEach(async () => {
  await bridge.stopFastPasteBridge();
  bridge.setDocDirectory(null);
  off();
  view.destroy();
  delete (window as any).electronAPI;
  vi.unstubAllGlobals();
  await core.idle();
  await fs.rm(path.dirname(root), { recursive: true, force: true });
});

describe('files', () => {
  beforeEach(async () => {
    await put('Neg/DA/Deterrence DA.cmir', neg(), 1000);
    await put('Neg/Heg Good.docx', neg(), 3000);
    await put('Aff.cmir', neg(), 2000);
    await index();
  });

  it('lists pinned files, then the latest', async () => {
    expect(await names()).toEqual(['Heg Good', 'Aff', 'Deterrence DA']);
    toggleManualPin(path.join(root, 'Neg/DA/Deterrence DA.cmir'));
    const { ok, files } = await call('files', {});
    expect(ok).toBe(true);
    expect(files.map(({ file: _f, ...rest }: any) => rest)).toEqual([
      { name: 'Deterrence DA', folder: 'Neg/DA', modified: 1_000_000, pinned: true },
      { name: 'Heg Good', folder: 'Neg', modified: 3_000_000, pinned: false },
      { name: 'Aff', folder: '', modified: 2_000_000, pinned: false },
    ]);
  });

  it('searches the way CardMirror does, by name and then folder', async () => {
    expect(await names('good')).toEqual(['Heg Good']);
    expect(await names('neg deterrence')).toEqual(['Deterrence DA']);
    expect(await names('nothing like it')).toEqual([]);
  });

  it('follows the exclusions, formats, order and first folders in Settings', async () => {
    settings.set('fileSearchTiebreak', 'alphabetical');
    expect(await names()).toEqual(['Aff', 'Deterrence DA', 'Heg Good']);
    settings.set('fileSearchHighestFolders', [path.join(root, 'Neg')]);
    expect(await names()).toEqual(['Deterrence DA', 'Heg Good', 'Aff']);
    settings.set('fileSearchFormats', 'cmir');
    expect(await names()).toEqual(['Deterrence DA', 'Aff']);
    settings.set('fileSearchExclusions', [path.join(root, 'Neg/DA')]);
    expect(await names()).toEqual(['Aff']);
  });

  it('stops at the limit', async () => {
    expect((await call('files', { limit: 2 })).files).toHaveLength(2);
  });

  it('says so when there are no search folders', async () => {
    settings.set('fileSearchRoots', []);
    expect(await call('files', {})).toEqual({ ok: false, error: 'no-folders' });
  });

  it('checks the folders for new files, but not on every keystroke', async () => {
    for (const q of ['d', 'de', 'det']) await names(q);
    expect(configured).toBe(1);
    settings.set('fileSearchRoots', [path.join(root, 'Neg')]);
    await names();
    expect(configured).toBe(2);
  });
});

describe('outline', () => {
  it.each(['Neg.cmir', 'Neg.docx'])('lists every line of %s, with its level and cite', async (name) => {
    await put(name, neg());
    await index();
    const lines = await linesOf('Neg');
    expect(lines.map(({ ref: _r, ...l }) => l)).toEqual([
      { level: 1, kind: 'pocket', text: 'Deterrence' },
      { level: 2, kind: 'hat', text: 'Link' },
      { level: 3, kind: 'block', text: 'Link---Signaling' },
      { level: 4, kind: 'tag', text: 'Arms sales signal resolve', cite: 'Smith 24' },
      { level: 4, kind: 'analytic', text: 'Link is about signal' },
      { level: 4, kind: 'tag', text: 'Defensive arms signal too', cite: 'Jones 25' },
      { level: 3, kind: 'block', text: 'Link---Uniqueness' },
      { level: 4, kind: 'tag', text: 'Resolve is high', cite: 'Lee 25' },
    ]);
    expect(new Set(lines.map((l) => l.ref)).size).toBe(8);
  });

  it('sends the citation, not evidence someone gave the cite style', async () => {
    const styled = (t: string) => schema.nodes['cite_paragraph']!.create(null, [text(t, 'cite_mark')]);
    await put('Neg.docx', doc(
      card(1, 'Evidence below', cite('Smith 24'), styled('leaked evidence')),
      card(2, 'Evidence beside', styled(`Jones 25 [professor] ${'leaked evidence '.repeat(50)}`)),
      card(3, 'Full citation', styled('Lee, professor at a school, 2025')),
    ));
    await index();
    const cites = (await linesOf('Neg')).map((l) => l.cite);
    expect(cites[0]).toBe('Smith 24');
    expect(cites[1]).toMatch(/^Jones 25 \[professor\] .*…$/);
    expect(cites[1].length).toBeLessThanOrEqual(101);
    expect(cites[2]).toBe('Lee, professor at a school, 2025');
  });

  it('reads a file once, and again when it changes', async () => {
    await put('Neg.cmir', neg(), 1000);
    await index();
    await linesOf('Neg');
    await linesOf('Neg');
    expect(reads).toEqual(['Neg.cmir']);
    await put('Neg.cmir', doc(head('block', 1, 'New')), 2000);
    expect((await linesOf('Neg')).map((l) => l.text)).toEqual(['New']);
  });

  it('keeps the newest version when an older read finishes last', async () => {
    await put('Neg.cmir', doc(head('block', 1, 'Old')), 1000);
    await index();
    const file = await fileNamed('Neg');
    let release = (): void => {};
    held = new Promise((r) => (release = r));
    const old = call('outline', { file });
    await vi.waitFor(() => expect(reads).toHaveLength(1));
    held = null;
    await put('Neg.cmir', doc(head('block', 1, 'New')), 2000);
    expect((await call('outline', { file })).lines[0].text).toBe('New');
    release();
    await old;
    expect((await call('outline', { file })).lines[0].text).toBe('New');
    expect(reads).toHaveLength(2);
  });

  it('keeps answering with more files open than it holds on to', async () => {
    for (let i = 0; i < 9; i++) await put(`F${i}.cmir`, doc(head('block', 1, `Block ${i}`)));
    await index();
    const files = (await call('files', {})).files as any[];
    const got = await Promise.all(files.map((f) => call('outline', { file: f.file })));
    expect(got.map((g) => g.lines?.[0].text)).toEqual(files.map((f) => `Block ${f.name.slice(1)}`));
  });

  it.each(['Neg.cmir', 'Neg.docx'])('gives %s the same refs every time, so a list can reopen where it was', async (name) => {
    await put(name, neg(), 1000);
    await index();
    const was = (await linesOf('Neg')).map((l) => l.ref);
    await fs.utimes(path.join(root, name), 2000, 2000);
    expect((await linesOf('Neg')).map((l) => l.ref)).toEqual(was);
    expect(reads).toHaveLength(2);
  });

  it('refuses a file that is gone, unreadable, excluded, or outside the folders', async () => {
    const p = await put('Neg.cmir', neg());
    await fs.writeFile(path.join(root, 'Broken.cmir'), 'not a file');
    await index();
    const file = await fileNamed('Neg');
    const gone = { ok: false, error: 'no-file' };
    expect(await call('outline', { file: await fileNamed('Broken') })).toEqual(gone);
    settings.set('fileSearchExclusions', [p]);
    expect(await call('outline', { file })).toEqual(gone);
    settings.set('fileSearchExclusions', []);
    settings.set('fileSearchRoots', [path.dirname(root)]);
    expect(await call('outline', { file })).toEqual(gone);
    settings.set('fileSearchRoots', [root]);
    expect((await call('outline', { file })).ok).toBe(true);
    await fs.rm(p);
    expect(await call('outline', { file })).toEqual(gone);
  });

  it('cannot be talked into reading anything else', async () => {
    await put('Neg.cmir', neg());
    await fs.writeFile(path.join(root, '../private.cmir'), serializeNative(neg()));
    await index();
    const [base] = JSON.parse(Buffer.from((await fileNamed('Neg')).split('.')[1]!, 'base64url').toString());
    reads = [];
    for (const rel of ['../private.cmir', 'x/../../private.cmir', '..\\private.cmir', 'notes.txt', '']) {
      const file = `cmfile1.${Buffer.from(JSON.stringify([base, rel])).toString('base64url')}`;
      expect((await call('outline', { file })).ok).toBe(false);
    }
    for (const file of ['', 'cmfile1.', 'cmfile1.%%%', 'cmsrc1.x', path.join(root, 'Neg.cmir')]) {
      expect(await call('outline', { file })).toEqual({ ok: false, error: 'bad-request' });
    }
    expect(reads).toEqual([]);
  });
});

describe('a block from a file', () => {
  it.each(['Neg.cmir', 'Neg.docx'])('brings its cards from %s, with the ids it was given', async (name) => {
    await put(name, neg());
    await index();
    const lines = await linesOf('Neg');
    const r = await apply(block(lines[2].ref, [20, 21, 22, 23]));
    expect(shape(view.state.doc)).toEqual([
      'hat 90 Deterrence DA',
      'block 20 Link---Signaling', 'paragraph read this one first',
      'tag 21 Arms sales signal resolve', 'cite_paragraph Smith 24, professor', expect.stringContaining('card_body secret evidence, the warrant'),
      'analytic 22 Link is about signal',
      'tag 23 Defensive arms signal too', 'cite_paragraph Jones 25, professor', 'card_body more secret evidence',
      'analytic 91 Last',
    ]);
    expect(r.made[0].map((l: any) => [l.id, l.kind, l.text, l.cite])).toEqual([
      [id(20), 'block', 'Link---Signaling', undefined],
      [id(21), 'tag', 'Arms sales signal resolve', 'Smith 24'],
      [id(22), 'analytic', 'Link is about signal', undefined],
      [id(23), 'tag', 'Defensive arms signal too', 'Jones 25'],
    ]);
    // `made` is what `watch` says, so Ebb can take it as the doc's word.
    expect((await call('watch', {})).lines.slice(1, 5)).toEqual(r.made[0]);
  });

  it('is exactly what CardMirror\'s own search would insert', async () => {
    // Everything a section can hold: a picture, a table, a linked copy and a live view.
    const cell = (t: string) => schema.nodes['table_cell']!.create(null, schema.nodes['paragraph']!.create(null, schema.text(t)));
    const table = schema.nodes['table']!.create(null, schema.nodes['table_row']!.create(null, [cell('a'), cell('b')]));
    const source = doc(
      head('hat', 1, 'Link'),
      head('block', 3, 'Everything'),
      card(4, 'Arms', cite('Smith 24'), body(text('the warrant', 'highlight', 'underline_mark', 'bold'), picture()), table),
      zone(card(5, 'From a linked copy', body(text('x', 'highlight')))),
      createSelfRefNode(schema, id(8), 'Impact'),
      head('block', 8, 'Impact'),
      card(9, 'War', cite('Lee 25'), body(text('y', 'highlight'))),
    );
    await put('Neg.cmir', source);
    await index();
    const lines = await linesOf('Neg');
    expect(lines.map((l) => l.text)).toEqual(['Link', 'Everything', 'Arms', 'From a linked copy', 'War', 'Impact', 'War']);

    // The path the palette takes (quick-card-search-ui.ts, speech-doc-send.ts).
    const parsed = parseNative(await fs.readFile(path.join(root, 'Neg.cmir'))).doc;
    const picked = extractFile(parsed, new Set()).outline.find((e) => e.label === 'Link')!;
    const own = rewriteHeadingIds(flattenZonesInSlice(flattenSelfRefsInSlice(parsed.slice(picked.from, picked.to), parsed, newHeadingId)));

    const before = view.state.doc.child(0).nodeSize;
    expect((await apply(block(lines[0].ref, [20, 21, 22, 23, 24, 25, 26]))).ok).toBe(true);
    const got = view.state.doc.slice(before, before + own.content.size).content;
    expect(got.childCount).toBe(own.content.childCount);
    expect(idIndependentHash(got)).toBe(idIndependentHash(own.content));
    expect(JSON.stringify(got.toJSON())).toContain(PIXEL);
  });

  it('a card brings only itself, and a line in a live view can be picked too', async () => {
    await put('Neg.cmir', doc(head('block', 1, 'A'), createSelfRefNode(schema, id(3), 'B'), head('block', 3, 'B'), card(4, 'Card', body(text('evidence'))), para('loose')));
    await index();
    const lines = await linesOf('Neg');
    expect(lines.map((l) => l.text)).toEqual(['A', 'Card', 'B', 'Card']);
    expect((await apply(block(lines[1].ref, [20]))).ok).toBe(true);
    expect(shape(view.state.doc)).toEqual(['hat 90 Deterrence DA', 'tag 20 Card', 'card_body evidence', 'analytic 91 Last']);
  });

  it('is one undo step with the changes around it, or none with undo off', async () => {
    await put('Neg.cmir', neg());
    await index();
    const lines = await linesOf('Neg');
    const was = view.state.doc;
    const r = await apply(
      { do: 'insert', after: null, lines: [{ id: id(30), kind: 'analytic', text: 'Overview' }] },
      block(lines[6].ref, [20, 21]),
      { do: 'move', ids: [id(20), id(21)], after: id(91) },
    );
    expect(r.made.map((m: any[]) => m.length)).toEqual([1, 2, 0]);
    expect(liveIds(view.state.doc)).toEqual([30, 90, 91, 20, 21]);
    undo(view.state, (tr) => view.dispatch(tr));
    expect(view.state.doc.eq(was)).toBe(true);
    await call('apply', { doc: 'd-1', call: 'partner', undo: false, changes: [block(lines[7].ref, [40])] });
    undo(view.state, (tr) => view.dispatch(tr));
    expect(liveIds(view.state.doc)).toEqual([90, 40, 91]);
  });

  it('goes in once when the same call is sent twice', async () => {
    await put('Neg.cmir', neg());
    await index();
    const body = { doc: 'd-1', call: 'c-same', undo: true, changes: [block((await linesOf('Neg'))[7].ref, [20])] };
    const [a, b] = await Promise.all([call('apply', body), call('apply', body)]);
    expect(b).toEqual(a);
    expect(await call('apply', body)).toEqual(a);
    expect(liveIds(view.state.doc)).toEqual([90, 20, 91]);
  });

  it('a .cmir ref still works after the heading is reworded and the file moves on', async () => {
    await put('Neg.cmir', neg(), 1000);
    await index();
    const { ref } = (await linesOf('Neg'))[7];
    await put('Neg.cmir', doc(head('block', 1, 'New first'), card(8, 'Resolve is very high', body(text('newer')))), 2000);
    expect((await apply(block(ref, [20]))).made[0][0].text).toBe('Resolve is very high');
  });

  it('a .docx ref finds its heading by the words', async () => {
    const plain = (...rest: PMNode[]) => doc(head('block', 1, 'Top'), ...rest);
    await put('Neg.docx', plain(card(2, 'Same words', body(text('old')))), 1000);
    await index();
    const { ref } = (await linesOf('Neg'))[1];
    await put('Neg.docx', plain(card(7, 'Above'), card(8, 'Same words', body(text('new')))), 2000);
    expect((await apply(block(ref, [20]))).ok).toBe(true);
    expect(shape(view.state.doc)).toContain('card_body new');
    await put('Neg.docx', plain(card(8, 'Other words')), 3000);
    expect(await apply(block(ref, [21]))).toEqual({ ok: false, error: 'stale-ref', at: 0 });
  });

  it('never guesses between two .docx headings with the same words', async () => {
    const two = (a: string, b: string) => doc(head('block', 1, 'Perm'), card(2, a), head('block', 3, 'Perm'), card(4, b));
    await put('Neg.docx', two('one', 'two'), 1000);
    await index();
    const second = (await linesOf('Neg'))[2].ref;
    expect((await apply(block(second, [20, 21]))).made[0][1].text).toBe('two');
    // The first one is gone, so the one left has to be shown to be the right one.
    await put('Neg.docx', doc(head('block', 3, 'Perm'), card(4, 'two')), 2000);
    expect((await apply(block(second, [22, 23]))).ok).toBe(true);
    await put('Neg.docx', doc(head('block', 1, 'Perm'), card(2, 'one')), 3000);
    expect(await apply(block(second, [24, 25]))).toEqual({ ok: false, error: 'stale-ref', at: 0 });
  });

  it('refuses when the block has more or fewer lines than Ebb thinks', async () => {
    await put('Neg.cmir', neg());
    await index();
    const lines = await linesOf('Neg');
    const was = view.state.doc;
    for (const ids of [[20], [20, 21, 22]]) {
      expect(await apply(block(lines[6].ref, ids))).toEqual({ ok: false, error: 'stale-ref', at: 0 });
    }
    expect(view.state.doc).toBe(was);
  });

  it('changes nothing when any part is refused, and says which', async () => {
    await put('Neg.cmir', neg());
    await index();
    const { ref } = (await linesOf('Neg'))[7];
    const was = view.state.doc;
    const good = block(ref, [20]);
    expect(await apply(good, block(ref, [90]))).toEqual({ ok: false, error: 'changed', at: 1 });
    expect(await apply(good, block(ref, [20]))).toEqual({ ok: false, error: 'changed', at: 1 });
    expect(await apply(good, block(ref, [21], 99))).toEqual({ ok: false, error: 'changed', at: 1 });
    expect(await apply(good, { ...good, ids: ['h1'] })).toEqual({ ok: false, error: 'bad-request', at: 1 });
    expect(await apply(good, { ...good, ids: [] })).toEqual({ ok: false, error: 'bad-request', at: 1 });
    expect(await apply(good, { ...good, ref: 'cmref1.x' })).toEqual({ ok: false, error: 'bad-request', at: 1 });
    await fs.rm(path.join(root, 'Neg.cmir'));
    expect(await apply({ do: 'remove', id: id(91) }, good)).toEqual({ ok: false, error: 'stale-ref', at: 1 });
    expect(view.state.doc).toBe(was);
  });

  it('refuses another doc and a locked doc', async () => {
    await put('Neg.cmir', neg());
    await index();
    const change = block((await linesOf('Neg'))[7].ref, [20]);
    expect(await call('apply', { doc: 'd-2', call: 'c-x', changes: [change] })).toEqual({ ok: false, error: 'wrong-doc' });
    view.dispatch(view.state.tr.setMeta(PMD_READ_MODE_TOGGLE, true));
    expect(await apply(change)).toEqual({ ok: false, error: 'locked' });
  });
});

describe('what leaves CardMirror', () => {
  it('never card text or a full path, tokens included', async () => {
    await put('Neg/Deterrence DA.cmir', neg());
    await put('Neg/Deterrence.docx', doc(...Array.from({ length: 2 }, () => card(4, 'Same', body(text('secret evidence'))))));
    await index();
    for (const name of ['Deterrence DA', 'Deterrence']) {
      const lines = await linesOf(name);
      await apply(block(lines.at(-1).ref, [20 + calls]));
      await apply(block(lines[0].ref, [20]));
    }
    await call('outline', { file: 'nonsense' });
    await call('watch', {});
    expect(everything).toContain('Smith 24');
    expect(decoded()).toContain('Deterrence DA.cmir');
    for (const secret of ['secret', 'warrant', 'read this one first', root, path.dirname(root), os.tmpdir()]) {
      expect(decoded()).not.toContain(secret);
    }
  });

  it('with the switch off, nothing: no file is looked at and none is named', async () => {
    await put('Deterrence DA.cmir', neg());
    await index();
    const file = await fileNamed('Deterrence');
    const { ref } = (await linesOf('Deterrence'))[7];
    everything = '';
    reads = [];
    configured = 0;
    settings.set('externalFileSearch', false);
    const was = view.state.doc;
    expect(await call('files', {})).toEqual({ ok: false, error: 'files-disabled' });
    expect(await call('outline', { file })).toEqual({ ok: false, error: 'files-disabled' });
    expect(await apply(block(ref, [20]))).toEqual({ ok: false, error: 'files-disabled', at: 0 });
    expect(everything).not.toContain('Deterrence');
    expect(reads).toEqual([]);
    expect(configured).toBe(0);
    expect(view.state.doc).toBe(was);
    // The rest of the bridge is not part of this switch.
    expect((await apply({ do: 'remove', id: id(91) })).ok).toBe(true);
  });

  it('turning the switch off stops an answer already on its way', async () => {
    await put('Neg.cmir', neg());
    await index();
    const query = core.query;
    core.query = async (q) => {
      settings.set('externalFileSearch', false);
      return query(q);
    };
    expect(await call('files', {})).toEqual({ ok: false, error: 'files-disabled' });
  });

  it('never writes to a file', async () => {
    const p = await put('Neg.docx', neg(), 1000);
    await index();
    const was = await fs.readFile(p);
    await apply(block((await linesOf('Neg'))[2].ref, [20, 21, 22, 23]));
    expect((await fs.readFile(p)).equals(was)).toBe(true);
    expect((await fs.stat(p)).mtimeMs).toBe(1_000_000);
    expect(await fs.readdir(root)).toEqual(['Neg.docx']);
  });
});

it('a long file is listed to its last line', async () => {
  await put('Long.cmir', doc(...Array.from({ length: 5000 }, (_, i) => card(i + 1, `Tag ${i}`, body(text('words '.repeat(20)))))));
  await index();
  const lines = await linesOf('Long');
  expect(lines).toHaveLength(5000);
  expect(lines.at(-1).text).toBe('Tag 4999');
  expect((await apply(block(lines.at(-1).ref, [20]))).made[0][0].text).toBe('Tag 4999');
});
