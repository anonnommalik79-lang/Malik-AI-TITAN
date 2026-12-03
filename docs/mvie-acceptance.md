# MVIE §18: quality evidence and release gates

From `app/templates/sovereign-hub-ui` with Node 22 and `npm ci`:

```sh
npm run test:mvie-acceptance -- --report /tmp/mvie-offline.json
```

The runner executes selected real Node test modules and reports observed named
cases. It fails on a test failure, missing suite, duplicate name within a
suite, skipped case or fewer than 200 passing cases. A parameter variant is a
fixture case, not proof of a distinct end-to-end user journey. Neither catalog
entries nor viewport repetitions count toward the offline total. The report
does not mark browser or production results as passed. Olympus CI stores
offline results, the standard browser report and the additional screenshot
width report in separate files in the same artifact.

## Matrix

“Fixture” means a deterministic test with no real provider. “Browser” means a
real Chromium session with fixture responses/accounts, not production. “Gap”
marks something not established by this matrix.

| Requested category | Executable evidence | Gap |
| --- | --- | --- |
| Simple conversations | Generative UI and MVIE routing: greetings, ordinary text and explicit no-visual/no-photo requests | Naturalness on live Flash and MAX |
| Science | MVIE pendulum: tested small-angle model and numerical bounds | Scientific answer review across subjects |
| Mathematics | Function visualization and WGS84 coordinate tests | Numerical correctness of live free-form output |
| Programming | Generative UI keeps code plain; MAX code continuation fixtures; browser checks streamed code | Live cross-language compile/test on generated projects |
| Business | Calculators in the browser; independent editable state across answers | Live business-analysis recommendations |
| Finance | Chart evidence and routing reject mixed currencies; calculator outputs in browser | Live comparison against independently sourced data |
| Education | Pendulum simulation and selected educational layouts | Live teaching quality and age-appropriate explanations |
| Image analysis | Flash input bytes and receipt fixtures | Live image understanding across diverse photographs |
| Visual tutorials | Screenshot marks, zoom and reload in browser; screenshot-intent routing | Live localization across unfamiliar apps and languages |
| Internet search | Flash Google SSE recovery; MAX evidence coordinator; HTML evidence tests | Current results and real provider availability |
| Image search | No-visual/no-photo policy; browser loads a verified image despite failed thumbnail | Live matching, provenance, freshness and ranking |
| Analytics | Evidence-gated chart/scatter, data bounds, gaps and table sorting | Unseen documents and datasets on live providers |
| Complex compositions | Validation, layout and chart/table/graph/source restoration | More combinations and independent visual review |
| Multilingual | RU/KK/EN routing, refusals and context fixtures | Live grammar, factual quality and style in each language |
| Conversation continuation | Universal intent, Flash history and MAX code stream fixtures; browser edit/regenerate | Live provider follow-ups |
| Mobile | Full Chromium chat at 390/1440 px; screenshot marks also 320/375/430/768 | All widgets at all widths and real iOS Safari |
| Streaming | Chromium completion, cancel and recovery; MAX code replay fixtures | Live provider streams and production timing |
| Persistence | Flash fixture history; browser reload and older-answer isolation | Authorized account across devices |
| Tool errors | Flash grounding retries, MAX failover, thumbnail and browser errors | Live outage drill on staging |
| Security | Defensive runtime checks, source/URL filtering and UI validation | Separate security acceptance in an authorized environment |

## Unfinished release gates

With an authorized test account and explicit deployment/inference permission,
test Flash and MAX separately, after verifying the production revision. Cover
greeting/translation without visuals, a short follow-up, code and math, fresh web
sources, genuine photo matching, screenshot localization and reload. Record the
model, viewport, revision, observable output, source timestamps, and whether the
stream completed. Capture screenshots only from test data. Verification of a
public health endpoint alone does not satisfy any model gate. Do not treat the
fixture total as a completion percentage or report a live pass without evidence.
