# Malik Visual Intelligence: phase 1 engineering record

## Architecture and integration

- **Existing stack, not a second renderer.** Native Flash and MAX share the response profile and the optional `malik-ui` schema. The existing Markdown component applies the same explicit text-only and photo restrictions before instantiating in-chat visuals, including on restored messages. References, accepted charts and interactive state use existing storage paths. No migration.
- **Browser Flash.** The original question and provider prose are unchanged. For an explicit chart request with two to twelve literal labelled measurements and a single unit, Malik can compile a typed chart locally, validate its claims and append it once. No second model call for charts. The chart is omitted for unsupported syntax, ambiguity, duplicate labels, conflicting units, insufficient output budget, unfinished fences or existing visual output. It streams after the prose if the prose streamed; the saved response includes the same accepted structure. Native Flash/MAX still use the existing optional composition contract.
- **Grounded screenshots.** The original single raster attachment is bound by its stable ID. The model proposes normalized regions, and a separate bounded read of crops from the original verifies the visible labels before the red boxes are accepted. The original raster is not edited. Browser Flash and the native multimodal path both use the check for qualifying turns. Unreadable, ambiguous, rotated, invalid or missing targets do not receive invented marks. This is verification of visible labels, not proof that a model understood every UI workflow.
- **Evidence-safe charts.** Label, series, value and unit must match the user's stated data or an eligible read source, not merely a bag of co-occurring numbers. Unsupported data stay in prose with an explanation; values are not relabelled as observed. The legacy visual renderer also checks source-backed charts and dashboards and rejects structurally invalid distributions.
- **Photography.** Keep retrieved candidates bound to the requested entity and variants and require attribution for exact entity matches. Deduplicate equivalent asset URLs without accepting another entity's photo or substituting a web screenshot for an uploaded one.
- **Interactivity.** Declarative boolean bindings use the existing checklist component with progress, accessible controls and message-scoped storage. Nothing is stored for an anonymous widget instance. Calculations and updates run locally.

## Verification in the engineering environment

- 250 Gen UI test cases, including 206 routing/Flash cases and 18 chart evidence cases; RU, EN and KK matrix with positive and negative cases. Count is test cases, not 250 distinct features or live model generations.
- Chromium: checklist and screenshot overlay checks at 320, 375, 390, 430, 768 and 1440 px. Checklist reload, message isolation, controls and keyboard. Screenshot alignment before/after zoom, selected original raster, corrupt-image fallback and horizontal overflow checks.
- Browser Flash chart path: provider and storage are fixtures; real orchestration verifies original input, output budget and equality of streamed/returned/stored content. Screenshot vision verification uses real original/crop bytes and fixture provider responses, not a paid production call.
- Local microbenchmark (2,000 warmed calls, not end-to-end): greeting routing median 0.0025 ms, p95 0.0038 ms; 12-point local chart compile median 0.0835 ms, p95 0.3217 ms. These are CPU timings in one engineering environment, not Render latency or proof of a production speedup. Screenshot candidates may require an extra existing-provider request with a 16-second verification budget.

## Remaining coverage

- Live Flash/MAX on authorized test accounts, end-to-end production load and paid-provider tests were not run as part of this phase. Render remains unchanged by this work.
- The screenshot path supports one PNG/JPEG/WebP with readable text-labelled controls; not every icon, ambiguous multi-image question or historical attachment can be marked safely.
- Photo retrieval verifies metadata and attribution, not visual pixel identity or live availability of every result. Evidence binding accepts conservative data syntax and does not infer units, convert series or certify the truth of all source claims. Legacy user-origin attachment charts retain compatibility pending typed server provenance.
- The existing declarative chart/drawing registry remains extensible. Full maps, radar, general-purpose simulations and comprehensive legacy export grounding are not claimed complete.
