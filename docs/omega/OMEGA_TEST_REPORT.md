# OMEGA test evidence

Initial checkout: `47457678937566a43fe359a00d14b79362bbdcf1`.

- Added route-plan regression for “Теперь понял?” and RU/KK/EN equivalents. On
  the unchanged checkout the new test fails for the exact first prompt. The
  evidence router must keep the earlier subject but not search, translate, or
  carry an earlier PDF instruction into another export.
- Existing conversation baseline: 81/88; seven short follow-ups chose an
  incorrect action. This was present before the change, not an acceptance pass.
- Visual baseline: real Markdown renderer emitted an unrelated phase diagram
  for the supplied GPT Dots prompt and an unrelated image on “Теперь понял?”
  under synthetic conditions. This is not a reproduction against production.
- Continuity baseline: a direct retry POST with a stopped worker and persisted
  checkpoint could return HTTP 200 while starting no work. The owner-scoped
  route fixture distinguishes retrieval, execution and delivered status.

No production inference, real repository operations from test recipes, paid
calls, or deployments are counted here.

## Shared intent candidate

- `test:on-topic` passed with the RU/KK/EN understanding-check regression and
  positive controls for explicit follow-up work. Classification keeps the
  anchor, but web search, reference images and inherited file export stay off.
- `test:conversation-continuity` passed 88/88 (same fixture inventory as the
  81/88 baseline). Shared closed follow-up detection prevents short operations
  such as “Доделай”, “Қайта жаса” and “Неге?” from becoming public entity lookup.
- `test:domain-intelligence` and `test:live-intelligence` passed as **offline
  deterministic suites**, including the 37/37 chat reliability fixtures.
  Their names do not mean that live Flash/MAX ran.


## Renderer and Work candidates

- `verify-inline-photos`: actual renderer, 26 negative prompt/context fixtures
  and 9 positive visual controls passed. Named scenes remain separate from
  chart blocks; the legacy mixed-photo regression passes. This does not certify
  image relevance for arbitrary products or live search results.
- `test:work-runtime`: 16/16 against real retry route, executor and storage
  with fixture I/O. Bad scope fails closed; a deliberately delayed stale read
  does not execute a recovered step twice. Original SHA retained, zero
  repeated file reads and exactly one fixture model call.

## Flash original photo intake

- Red at `9ea3c9d`: with Flash selected, a real first-turn PNG attached in the
  welcome composer arrived at the browser request boundary under a JPEG name.
  The same request path does not recover bytes changed by client normalization.
- Green at 390 and 1440 px in Chromium: the actual welcome and active-chat
  composers submit original PNG and orientation-tagged JPEG bytes, names,
  types and byte counts. The stream endpoint is intercepted locally; no Flash
  provider was used. MAX still uses its existing normalization path.
- Multimodal fixtures, attachment menu, chat home and TypeScript passed.
- To reproduce on a loopback dev dashboard, enable
  `NEXT_PUBLIC_MALIK_FLASH_PREVIEW=1` and `NEXT_PUBLIC_MALIK_FLASH_BROWSER=1`
  for the local server. Run `MALIK_QA_FLASH_PHOTO=1 MALIK_QA_ONLY="OMEGA Flash photo"
  MALIK_QA_WIDTHS=390,1440 node scripts/verify-chat-streaming-live.mjs` from the
  web app, with the usual local Chromium settings.

## Long text attachment bookends

- Red at `ad95443`: a browser fixture exceeded 600,000 UTF-16 code units.
  The first real composer sent the heading but dropped the final marker.
- Green in Chromium at 390 and 1440 px: both real composers include the actual
  beginning and end within the unchanged upload cap, announce that the middle
  was omitted, and retain the end in the compact local history snapshot within
  its separate 180,000-unit cap. No provider was called.
- `test:titan-stage-a` equivalent: 28/28, including unchanged short text,
  Unicode-safe clipping, a bounded history snapshot, and the final marker in
  the context fed to the model. The server labels omitted material as a context
  limit, not as proven irrelevant.
- Scope: text file uploads in chat. This is not a full-file index or a claim to
  read the unuploaded middle; other file extractors and OCR remain separate.

## Word document tables

- Red at 8d3b80e: the actual attachment router preserved words and numbers
  but put each on its own line, losing the relationship of 1250 KZT to North
  district, and the column position of USD after an empty amount cell.
- The fixed router emits each ordinary table row as an ordered JSON array,
  retaining empty cells, paragraphs inside one cell, and surrounding prose.
  Real local DOCX fixtures also cover two tables, alternate namespace prefixes,
  XML entity decoding, and an explicit omission for nested tables.
- Run `node scripts/verify-chat-docx.mjs` from the web app, or run
  `npm run test:multimodal`. No inference, rendering, OCR, or macro execution.
  Merged cells/visual layout are not reconstructed.

## XLSX cell identity

- Red: the real chat attachment router sent shared-string indices as 0 and 1,
  put the strings in a detached dictionary, and flattened a sparse row without
  its C2 address. A local test asked for C2 on two sheets.
- Green: both sheets preserve their file boundary and exact C2 values, along
  with named coordinates for shared and inline text. Blank coordinates do not
  shift populated ones. A formula shows only the cached value (or explicitly
  no available value); it is never evaluated by the reader. Sparse cell and
  address scope is covered by a real ZIP fixture and the actual chat router.
- Multimodal/screenshot, data analyst, Work documents 7/7, OS core 21/21, and
  TypeScript/lint passed locally. No external inference.
- This reads explicitly addressed cells in standard worksheet member files. It
  does not implement workbook formatting, names, dates, macros, merged-cell
  interpretation, XLSB, or full Office compatibility.
