# OMEGA: core hardening phase 1

This change modifies the existing runtime rather than creating a second production engine.

- Deadline: cancellation is observed even if a provider does not settle; rescue has its own bounded signal and wall time; partial text is preserved; quota failures do not trigger rescue.
- Stream: late callbacks are ignored after close/cancellation, and rescue uses the same deadline signal.
- Coding runtime: the parent signal propagates through provider candidates and continuation calls.
- Agent runtime: bounded specialist and reviewer stages; the reviewer receives the actual specialist reports as untrusted data. This is report review, not verified final-answer execution.
- Queue status: no claim of durable Redis readiness when the implementation is a process-local map.

## Subsequent migration gates

1. Verify CI and existing chat stream regression tests before any merge or deployment.
2. Audit actual queue call sites and replace only active critical paths with durable leases, owner-scoped jobs, idempotency and recovery. Existing encrypted PostgreSQL private-state storage is a candidate, not an excuse to invent a second data store.
3. Audit history and persistence across both SSE and JSON routes; migration needs durable acknowledgement, cross-device consistency and storage outage tests.
4. Move shared routing and contracts into the existing core, behind feature flags; preserve existing entitlements, provider adapters and UI.
5. Add final-artifact verification, tool permissions, sandbox and benchmark gates. Never report an external action as completed without evidence.
6. Remove legacy modules only after import/reference audit and regression coverage. No production data deletion in this phase.

No additional paid service is required for this patch. Live provider behavior, database outage recovery and production reliability have not been verified by the isolated tests.

## Phase 2: persistence invariants and cleanup

- Removed the unused process-local queue module (index, worker and type files) and the no-op chat-persistence stub. GitHub code search found only self/internal references; the active background chat store remains in use. The full build must validate the removal.
- Checkpoint reconciliation preserves the longest compatible prefix, rejects divergent pending content, prevents terminal-state regression, and rechecks an expired lease against the current CAS revision. Final confirmed content can intentionally replace draft text.
- Private JSON reads prefer bounded streaming rather than allocating a complete S3 object before validating its size.
- Added three real-store memory regression tests. Durable database race simulation and live recovery remain required. Legacy cloud fallback is not a distributed CAS worker.

## Phase 3: MAX routing and context integrity

- Conflicting completion IDs now interrupt the winning stream instead of silently discarding foreign chunks and accepting a subsequent DONE. Non-SSE frames are bounded by the shared wire limit; stream exceptions cannot be treated as clean completion.
- Cancellation checked before model discovery, after discovery, before direct provider attempts, and before publishing or accepting late output. Cancellation is not counted as provider network failure.
- Invalid history-window configuration falls back to bounded defaults; direct routing supplies the original task prompt when selecting history; vision fallbacks require vision capability.
- Three additional tests in the existing MAX suite cover completion identity conflict, pre-cancelled generation, and malformed history configuration. No separate model router, API, or paid dependency was added. Full production behavior still requires verification.

### Phase 3 follow-up: stop and release discipline

The Phase 2 CI reported 49 of 57 release suites passed. The local Stop endpoint previously raced the persistence reader by storing an empty terminal failure before the reader could preserve its latest prefix. Local Stop now aborts the registered controller and leaves finalization to the reader; a remote Stop still writes cancellation for the owning process to observe. The existing TITAN Stop regression checks actual retained text. The long-code source assertion now explicitly requires propagation of the cancellation signal into the attachment-enriched agent runtime, and the completion identity fixture now uses the actual standardized provider envelope. Distributed cancellation enrichment, the other failed release suites, lint and full build remain unverified. Main commits use [skip render] until the owner requests a deployment.

## Phase 4: scoped context and memory

- Account history merge requires a surviving active chat; stale/deleted chat mirrors cannot be joined into a different conversation. Divergent partial answers and changed message roles cannot overwrite existing records.
- Invalid stored envelopes fail as an outage instead of being returned as empty history.
- Client context parses only the suffix after the original question and treats browser-supplied memory as untrusted context, not authenticated receipts. Clipping respects the exact configured bound.
- Flash lexical retrieval samples the head and tail of long messages and centers relevant excerpts around the matching term; malformed transcript entries are ignored. Attachment metadata is shape-checked before reading it.
- Five offline tests added to OMEGA CI. No data migrations, new dependencies, or live deployments. Lexical retrieval is still not a vector database; full cross-device and live provider validation remains required.

## Phase 5: tools and agent integrity

- Deployment-wide MCP credentials are now owner-only (verified entitlement); ordinary account-scoped plugins are unchanged. Public MCP needs per-user authorization before being exposed. Calls retain explicit confirmation, bounded body/rate limits, parent cancellation, bounded response streams and matching JSON-RPC IDs. MCP tool errors no longer look successful; raw upstream errors are not exposed.
- Execution receipts retain terminal outcomes and omit failed/unconfirmed sources. Skills validate finite integer budgets, reject cancelled starts, and avoid automatic same-run publication retries.
- Five isolated tests cover MCP wire parsing and tool outcomes. Updated the existing MAX foreign-completion fixture to assert interrupted primary output instead of silent success after a protocol conflict. Full CI, live MCP interoperability and distributed side-effect idempotency remain unverified.

## Phase 6: isolated executor and verification integrity

- Website and Node test receipt adapters share a bounded, cancellation-aware UTF-8/JSON reader. Website fetch and body have an additional finite deadline; polling validates the exact remote job ID as well as source hash and isolation type. Invalid Node executor configuration remains not_run rather than a fake pass.
- Proof passports cannot silently discard a required failure at the 40-check boundary. Excess checks are represented conservatively; omitted checks cannot establish full PASS. Non-run commands do not appear as observed operations.
- Workspace and exported artifacts reject Unicode/case aliases and file-directory path collisions, including the reserved proof-document export path. No execution on the web host was added.
- Added five offline OMEGA tests and a website executor adapter regression. A real external worker and its isolation have not been provisioned or tested by this change. Production CI still has unrelated failures and remains a release gate. No Render deploy requested.

## Phase 7: evaluation and release evidence

- The release regression gate now emits a versioned JSON report with the exact commit, per-suite outcomes/durations and explicit fail/timeout/interruption/not_run states. GitHub CI publishes the report even when a suite fails; the gate still fails on any unsuccessful suite. Suite totals are not individual test counts or model benchmark scores.
- Existing deterministic intent benchmark derives the denominator from the actual corpus, rejects duplicate/empty prompts, and records failures observed in any repetition instead of only the first iteration.
- Four offline tests protect evaluation accounting and corpus integrity. No live API calls, paid dependencies, deployment or claims of independent model-quality measurements. Baseline full CI remains red; the final integration phase must address actual failed suites rather than lowering release standards.

## Phase 8: final integration and release gate

- Prior Phase 7 production CI: 51/57 offline release suites passed; OMEGA invariants passed. Full build, lint, voice and recovery were red. This is not a release-ready baseline.
- Fixed deadline handling so already-terminal quota/auth/user-stop errors do not trigger redundant pipeline stop; explicit abort signals still stop uncooperative work. Corrected the existing liveness assertion to distinguish these paths and strengthened OMEGA quota coverage.
- Explicit named diagrams now take precedence over generic drawing intent. Updated stale test wiring for the chat build compact-turn condition, actual freshness arguments for research tests and the voice loader's real question-shape dependency.
- CI report upload explicitly includes the hidden report path and fails if the report is missing. ESLint excludes only two pinned third-party React production bundles; first-party lint remains mandatory. Remaining first-party diagnostics and other failed suites are not waived.
- Release checklist: all OMEGA tests, all release groups, typecheck, lint, production build, then owner-authorized deployment and live smoke. No deployment was initiated. Runtime sandbox and live model quality still need independent validation.

## Long-answer continuation hardening

- Exact continuation seam matching uses bounded full-answer history and linear suffix matching rather than prematurely accepting a shorter repeated heading. Candidate tracking is incremental and capped; repetitive prefixes use geometric probe expansion. No global fuzzy deletion of legitimate repeated text.
- Automatic resume initializes the canonical previous text without replaying it to the wire; raw continuation checkpoints retain trailing whitespace. A provider STOP with only repeated material cannot turn an incomplete answer into a successful one. Two no-progress replay rounds stop the loop, and the outer route does not restart a stalled or exhausted-budget answer.
- Added seven pure regression tests and a MAX provider fixture covering replay-only STOP and the no-replay resume contract. Live long-answer completion must still be verified after deployment. No file removed without evidence of being unused.

## Cross-layer continuation and evidence publication

- Keep outer automatic continuation tokens off the wire until the authoritative answer is assembled, preserving the live first-pass stream. Reject a resumed result that changes the original prefix. Do not grant a fresh 32k allowance per round.
- Give extracted document tasks substantive routing rather than a generic short-chat task shape; hold sourced rescue drafts for validation. Invalid upstream stream JSON is a visible interruption, not a silently dropped token. An ordered transport cannot downgrade to unsequenced deltas.
- Update the liveness fixture to honor explicit emitResumedPrefix=false and preserve significant whitespace; add divergent-resume, exhausted-budget, stalled and ordered-identity regressions. No assertion waived. External provider capacity and live reproduction remain unverified.
