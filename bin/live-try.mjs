#!/usr/bin/env node
/**
 * Try the live bridge (reference-docs/live-bridge.md) by hand, without Ebb.
 * CardMirror Live must be open, with a doc marked as the speech doc for all
 * but `files` and `outline`.
 *
 *   node bin/live-try.mjs                     list the lines, then follow changes (Ctrl-C stops)
 *   node bin/live-try.mjs add 3 "Some words"  add an analytic after line 3 (0 = at the top)
 *   node bin/live-try.mjs text 3 "New words"  reword line 3
 *   node bin/live-try.mjs move 3 7            move line 3, card and all, to after line 7
 *   node bin/live-try.mjs remove 3            delete line 3, card and all
 *
 * With "Allow file search for other apps" on, in Settings > Plugins:
 *
 *   node bin/live-try.mjs files               list your pinned files, then recent ones
 *   node bin/live-try.mjs files "deterrence"  search for a file
 *   node bin/live-try.mjs outline "deterrence"     list the lines of the first file found
 *   node bin/live-try.mjs block 3 "deterrence" 12  put its line 12, and all under it, after line 3
 *
 * Each change is one undo step in CardMirror. add, text, move, remove and
 * block change the speech doc, so use a copy of one you care about. No file
 * in your search folders is ever changed.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const appData = {
  darwin: join(homedir(), 'Library', 'Application Support'),
  win32: process.env.APPDATA ?? '',
}[process.platform] ?? process.env.XDG_DATA_HOME ?? join(homedir(), '.local', 'share');
const dir = process.env.CARDMIRROR_BRIDGE_DIR ?? join(appData, 'cardmirror-bridge');

const stop = (why) => {
  console.error(why);
  process.exit(1);
};

let session;
try {
  session = JSON.parse(readFileSync(join(dir, 'cardmirror.session.json'), 'utf8'));
} catch {
  stop('CardMirror Live is not open.');
}

async function call(method, route, body) {
  const res = await fetch(`http://127.0.0.1:${session.port}/live/v1/${route}`, {
    method,
    headers: { 'X-Bridge-Token': session.token, 'X-App-Id': 'live-try', 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  }).catch(() => stop('CardMirror closed, or is not answering.'));
  return res.json();
}

/** A call, made again until you have allowed this script in CardMirror. */
async function ask(route, body) {
  for (let asked = false; ; asked = true) {
    const answer = await call('POST', route, body);
    if (answer.pending !== 'consent') return answer;
    if (!asked) console.log('Click Always Allow in CardMirror. (Allow Once covers one call, and this makes many.)');
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/** `watch`, asking again until it has something to say. */
async function watch(rev) {
  for (;;) {
    const answer = await ask('watch', { rev, wait: 20_000 });
    if (answer.error === 'no-speech-doc') {
      console.log('Mark a doc as the speech doc in CardMirror...');
    } else if (!answer.ok) {
      stop(`watch: ${answer.error}`);
    } else if (answer.lines) {
      return answer;
    }
  }
}

const show = (l, i) => {
  const indent = '  '.repeat({ pocket: 0, hat: 1, block: 2 }[l.kind] ?? 3);
  return `${String(i + 1).padStart(4)}  ${l.stamp ? `${l.stamp.slice(0, 6)}  ` : ''}${indent}${l.text}${l.cite ? `  [${l.cite}]` : ''}`;
};

const WHY = {
  'files-disabled': 'File search is off. Turn on "Allow file search for other apps" in CardMirror, in Settings > Plugins.',
  'no-folders': 'CardMirror has no search folders. Add one in Settings > Files.',
  'no-file': 'That file is gone, or CardMirror can\'t read it.',
  'no-window': 'CardMirror has no window open.',
};
async function askFiles(route, body) {
  const answer = await ask(route, body);
  return answer.ok ? answer : stop(WHY[answer.error] ?? `${route}: ${answer.error}`);
}
/** The first file found for `query`, and its lines. */
async function open(query = '') {
  const [file] = (await askFiles('files', { query, limit: 1 })).files;
  if (!file) stop(`No file found for "${query}".`);
  const started = Date.now();
  const { lines } = await askFiles('outline', { file: file.file });
  console.log(`\n${[file.folder, file.name].filter(Boolean).join('/')}: ${lines.length} lines in ${Date.now() - started} ms`);
  return lines;
}

const hello = await call('GET', 'hello');
if (!hello.live) stop('The CardMirror that is open is not CardMirror Live. Close it and open that one.');
console.log(`hello: live ${hello.live}, features: ${hello.features.join(', ')}`);

const [what, a, b, c] = process.argv.slice(2);
if (what === 'files') {
  const { files } = await askFiles('files', { query: a ?? '' });
  for (const f of files) console.log(`  ${f.pinned ? '*' : ' '} ${f.name}${f.folder ? `  (${f.folder})` : ''}`);
  console.log(`${files.length} files${files.some((f) => f.pinned) ? ', * is pinned' : ''}`);
  process.exit();
}
if (what === 'outline') {
  (await open(a)).forEach((l, i) => console.log(show(l, i)));
  process.exit();
}

/** Line `n` of a file and every line under it, as one insert. */
async function block(after, query, n) {
  const lines = await open(query);
  const i = Number(n) - 1;
  const top = lines[i] ?? stop(`That file has no line ${n}.`);
  let end = i + 1;
  while (lines[end]?.level > top.level) end++;
  console.log(`putting in "${top.text}", ${end - i} lines`);
  return { do: 'insert', after, ref: top.ref, ids: lines.slice(i, end).map(() => randomUUID()) };
}

let now = await watch();
const line = (n) => now.lines[Number(n) - 1] ?? stop(`There is no line ${n}.`);
const spot = (n) => (n === '0' ? null : line(n).id);
const change = {
  add: () => ({ do: 'insert', after: spot(a), lines: [{ id: randomUUID(), kind: 'analytic', text: b }] }),
  text: () => ({ do: 'text', id: line(a).id, was: line(a).text, text: b }),
  move: () => ({ do: 'move', ids: [line(a).id], after: spot(b) }),
  remove: () => ({ do: 'remove', id: line(a).id, stamp: line(a).stamp }),
  block: () => block(spot(a), b, c),
}[what];

if (what && !change) stop(`I don't know "${what}". Try add, text, move, remove, files, outline or block.`);
if (change) {
  const body = { doc: now.doc.id, call: randomUUID(), undo: true, changes: [await change()] };
  const answer = await call('POST', 'apply', body);
  const again = await call('POST', 'apply', body);
  console.log(`apply: ${answer.ok ? 'done' : `refused (${WHY[answer.error] ?? answer.error})`}`);
  if (JSON.stringify(again) === JSON.stringify(answer)) console.log('sent the same call again: same answer, nothing done twice');
  else stop('The same call got a different answer the second time. That is a bug.');
  now = await watch();
}

console.log(`\n${now.doc.title}${now.doc.locked ? '  (locked)' : ''}${now.doc.shared ? '  (co-edited)' : ''}`);
now.lines.forEach((l, i) => console.log(show(l, i)));

while (!what) {
  const was = now;
  now = await watch(was.rev);
  const before = new Map(was.lines.map((l) => [l.id, l]));
  const after = new Set(now.lines.map((l) => l.id));
  console.log(`\n${new Date().toLocaleTimeString()}  ${now.doc.title}${now.doc.locked ? '  (locked)' : ''}`);
  for (const l of was.lines) if (!after.has(l.id)) console.log(`  gone     ${l.text}`);
  now.lines.forEach((l, i) => {
    const old = before.get(l.id);
    if (!old) console.log(`  new   ${show(l, i)}`);
    else if (old.text !== l.text) console.log(`  words ${show(l, i)}`);
    else if (old.stamp !== l.stamp) console.log(`  card  ${show(l, i)}`);
  });
  const kept = (lines, others) => lines.filter((l) => others.has(l.id)).map((l) => l.id).join();
  if (kept(was.lines, after) !== kept(now.lines, before)) console.log('  the order changed');
}
