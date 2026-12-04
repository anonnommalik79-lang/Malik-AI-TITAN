# Project OMEGA: verified work and next actions

Scope: Flash, MAX and the shared chat runtime. This is the new 20-stage brief, not
the earlier MVIE stage numbering. Previous work is evidence only where the
corresponding route and behavior still match. See the existing
[core hardening notes](../OMEGA_CORE_HARDENING.md) and
[MVIE acceptance scope](../mvie-acceptance.md).

| Stage | Status | Current evidence or next acceptance gate |
| --- | --- | --- |
| 01 Architecture | IN_PROGRESS | Trace shared intent, evidence and visual paths, then the Work retry endpoint. Do not replace the existing runtime wholesale. |
| 02 Cognitive core | TESTING | Confirm short understanding checks are not lookups, translations, or inherited tool actions. |
| 03 Context | TESTING | Retain the previous subject without redoing its request; run the 88-dialogue regression suite. |
| 04 Memory | NOT_STARTED | Audit cross-session selection, account isolation, edits and deletion against fixtures. |
| 05 Search | IN_PROGRESS | Keep conversational text out of named lookup; test factual lookups and evidence windows independently. |
| 06 Tool routing | TESTING | Check no web, images or exports on a conversational acknowledgment. |
| 07 MVIE 2.0 | IN_PROGRESS | Renderer regression: 26 negative and 9 positive cases; exact brand registry reuses known identities, not all software. |
| 08 Response | NOT_STARTED | Confirm Markdown, maths, language and stop/continue behavior on the integrated build. |
| 09 Code | NOT_STARTED | Audit concrete repository editing, validation and error-recovery paths. |
| 10 Execution | NOT_STARTED | Check existing sandbox permission boundaries and bounded benign execution. |
| 11 Files | TESTING | Flash image parity and bounded text bookends in both composers; remaining file formats and OCR are open. |
| 12 Artifacts | NOT_STARTED | Verify outputs by parsing files and through chat downloads. |
| 13 Multimodal | TESTING | Verify attachment identity before inference; model understanding and real provider handoff are separate gates. |
| 14 Science | NOT_STARTED | Benchmark bounded numerical and explanatory tasks with verified references. |
| 15 Orchestration | NOT_STARTED | Audit when bounded specialist dispatch improves the result. |
| 16 Skills | NOT_STARTED | Audit registry, permission declarations, validation and fallback. |
| 17 Continuity | TESTING | Actual retry route fixture resumes once from the original SHA without a prior GET; lease across workers still unproven. |
| 18 Reliability | IN_PROGRESS | Exercise offline regressions; live latency and rendering are separate. |
| 19 Chat experience | NOT_STARTED | Keep approved home and branding; test output and accessibility. |
| 20 Final acceptance | BLOCKED | Requires a known deployed revision and authorized isolated Flash/MAX acceptance. |

A stage label is not a completion percentage. Fixtures, live provider runs,
browser rendering and deployment each need their own evidence.

First OMEGA runtime batch: PR #227 merged to main as `9ea3c9d58b0ff228e3aa291db228d8fb95d98316` after six pull-request checks. No Render deployment.

Original Flash photo intake: PR #228 landed as `ad954432f972b686a305fe7ccc2013e41321bf4f`, seven pull-request checks, no Render deployment.

Long text attachment excerpts: PR #229 landed as `8d3b80eb54ce852236149f8f1134720b7764030d` after seven pull-request workflows. No Render deployment was started.

Release candidate: integrates XLSX cell addresses (#230), DOCX table structure
(#231), PPTX presentation order (#232), strict PDF attachment availability
(#233), and multilingual short research intent routing (#234). All five source
changes are tested together as one release unit. Target: the existing Render
service on the main branch. A green CI build alone is not a live release.
