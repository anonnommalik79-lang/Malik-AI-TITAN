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
