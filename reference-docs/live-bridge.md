# Live bridge

Routes that keep another app in step with the speech doc, both ways. The app
can list the doc's lines, hear about changes as they happen, and make changes
of its own. Only this fork (CardMirror Live) has them.

They sit on the same local server as CardMirror's other routes, which work as
before: same port, same token, same permission. Code: `src/editor/live/` and
`apps/desktop/src/live-bridge.ts`. To try them by hand, `node bin/live-try.mjs`.

## Calling it

Read the port and token from `cardmirror.session.json` in the
`cardmirror-bridge` folder. Send two headers:

- `X-Bridge-Token`: the token.
- `X-App-Id`: your app's id, such as `ebb`. `hello` doesn't need it.

A wrong or missing token is a 403. `watch` and `apply` also need the user's
permission. The first call from a new app shows CardMirror's usual prompt:

| Situation | `watch` answers | `apply` answers |
|---|---|---|
| The user is being asked | `{ok:true, pending:"consent"}` | `{ok:false, error:"not-allowed", pending:"consent"}` |
| Denied | `{ok:false, error:"not-allowed"}` | the same |
| External apps are off | `{ok:false, error:"inserts-disabled"}` | the same |
| No `X-App-Id` | `{ok:false, error:"unidentified"}` | the same |

Nothing is saved up while the user decides, so call again. Wait a second or
more between tries: closing the prompt without answering means the next call
shows it again. The user has to pick **Always Allow**. "Allow Once" covers the
one call that asked, which had already been answered.

## Lines

A line is a pocket, hat, block, tag or analytic, plus the text under it down to
the next line.

```json
{ "id": "…", "kind": "tag", "text": "Arms sales signal resolve", "cite": "Smith 24", "stamp": "…", "source": "cmsrc1.…" }
```

- `id` is the heading's own id. It stays the same when the line is reworded or
  moved, and when the file is saved. A heading that has no id yet is left out
  until it gets one.
- `kind` is `pocket`, `hat`, `block`, `tag` or `analytic`.
- `cite` is there only when the card has one.
- `stamp` changes when anything in the line or the text under it changes,
  highlighting included. The same content gives the same stamp on every
  computer. Loose text under a hat counts toward the hat; the cards under it
  don't.
- `source` works with the older `/jump`, `/replace` and `/insert-after` routes.

Card text and full file paths are never in an answer.

## `GET /live/v1/hello`

```json
{ "ok": true, "live": 1, "features": ["sync"] }
```

The normal CardMirror answers 404. `features` says what is built: `"sync"` is
`watch` and `apply`.

## `POST /live/v1/watch`

```json
{ "rev": 1766500000000, "wait": 20000 }
```

Answers when the speech doc is different from what you were told at `rev`, and
has been still for 250 ms. Leave `rev` out the first time.

```json
{ "ok": true, "rev": 1766500000123,
  "doc": { "id": "…", "title": "Speech 2NC.cmir", "locked": false, "shared": "r-…" },
  "lines": [ … ] }
```

- `wait` is in milliseconds: 20000 if left out, 30000 at most. If nothing
  changed by then the answer is `{ok:true, rev}`. Call again.
- `rev` only means "what I was last told". Send it back as it is, and don't
  compare two of them. Any `rev` CardMirror doesn't recognize, such as one from
  before a restart, gets the whole list right away.
- If a different doc is marked, or the doc is renamed, it answers right away.
- `{ok:false, error:"no-speech-doc"}`: no doc was marked during the whole wait.
- `locked`: the doc can't be edited now. It is in read mode or the reading
  view, or the user is only watching someone else's session.
- `shared` is there only while the doc is being co-edited. It is the same on
  every computer in the session. It can't be used to join.
- A co-editor's changes count like the user's own.

Changes you made with `apply` don't wake it, as long as you pass the `rev` that
`apply` returned.

## `POST /live/v1/apply`

```json
{ "doc": "…", "call": "b0c1…", "undo": true, "changes": [ … ] }
```

- `doc` is `doc.id` from `watch`.
- `call` is a new unique string for each call, such as a UUID. If you don't hear
  back, send the same body again. CardMirror remembers each app's last 50 calls
  until it closes, and answers a repeat without doing anything twice.
- `undo`: `true` (or left out) makes the whole call one undo step. `false` keeps
  it out of undo, for changes that came from someone else.

The changes happen in order, each seeing the ones before it. All happen or none
do. The user's cursor stays in its words, and nothing takes focus or scrolls.

| Change | Fields | |
|---|---|---|
| `text` | `id`, `was`, `text`, `runs?` | Rewords a line. `was` must be its words now. Only the words that differ are touched. |
| `insert` | `after`, `lines: [{id, kind, text, runs?}]` | Adds lines. You choose each `id`, a new UUID, and it becomes the heading's id. |
| `move` | `ids`, `after` | Moves lines and the text under them, to sit in the order you list them. |
| `remove` | `id`, `stamp?` | Deletes a line and the text under it. With `stamp`, only if it still matches. |

- `after` is a line's `id`, or `null` for the top. New and moved lines go below
  all of that line's text.
- A line inside a linked copy counts as that whole copy when it is `after`:
  what you add goes below the copy, because refreshing the copy replaces
  everything in it.
- `runs` is `[[from, to, "b"|"i"|"u"], …]`, counted in characters of `text`.
  When it is there, the line's bold, italic and underline become exactly that.
  When it is left out, they stay as they are. To change only formatting, send
  the same `text` with new `runs`.
- If two lines have the same id, `remove` takes the one whose `stamp` matches,
  or the lower one if both do.
- `text` is one line, not empty, 8,192 characters at most.

```json
{ "ok": true, "rev": 1766500000456, "made": [ [], [ { "id": "…", "kind": "analytic", … } ] ] }
```

`made` has one list per change, holding the lines it added.

```json
{ "ok": false, "error": "changed", "at": 1 }
```

`at` is the change that failed, counted from 0. When it fails, nothing happened.

| Error | Meaning |
|---|---|
| `changed` | The line was reworded, edited or deleted, or the new id is taken. Call `watch` and work it out again. |
| `wrong-doc` | A different doc is the speech doc now. |
| `locked` | The doc can't be edited now, or an AI edit is running on that text. |
| `no-speech-doc` | No doc is marked. |
| `bad-request` | The call itself is wrong (HTTP 400). Don't send it again. |
| `internal` | CardMirror was busy or something broke (HTTP 500). It may still go through, so send the same `call` again to find out. |

CardMirror answers `apply` within 2.5 seconds.

## Good to know

- In a co-edited doc, undo joins changes made within about a second of each
  other when they only touch words. A `text` change sent while the user is
  typing can end up in the same undo step as their typing. Adding, moving and
  removing lines always gets its own step.
- A blank line at the very end of the doc stays last. New lines go above it.
