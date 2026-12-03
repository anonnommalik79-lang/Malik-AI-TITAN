# OMEGA: do not silently drop a PDF from a chat request

At `8d3b80e`, sending a readable PDF and one whose content was missing let the
shared attachment router call the model with only the readable PDF. The model
could answer as if it saw both. The missing-PDF check now returns an explicit
reupload message before inference. HTTP and SSE report distinct
`PDF_ATTACHMENT_MISSING` instead of a generic provider error. An external URL
alone is not inline PDF evidence and is not fetched.

`node scripts/verify-chat-pdf.mjs` exercises the real attachment router and
Gemini request construction, intercepting the HTTP boundary. The failing
baseline accepted a partial batch; the fixed build rejects it with zero
provider requests and forwards original bytes of a digitally authored PDF and
a one-page image-only PDF. The system instructions now ask for uncertainty on
unreadable pages, not reconstructed text. This is transport evidence only;
it is not proof of live OCR or that a PDF was read fully.

The separate Malik Oil/Work import uses bounded local Poppler when enabled,
with documented no-OCR semantics. It is not invoked by this generic chat
path. This change does not add local extraction, OCR, or new providers.

## GitHub regression triage

On `d05b419`, the provider-boundary PDF fixtures passed, but only 58 of 59
offline release suites passed. The web-recovery harness reported an unbound PDF
error type in the shared stream catch; the Skills E2E harness supplied a
router stub without that class. Both now exercise the route's stable error
code without sharing a constructor, and a dedicated SSE scenario verifies the
reupload message, no retry/rescue and no completed answer.

The two other Skills assertions failed identically on the unchanged
`8d3b80e` baseline: short test phrases entered public-entity lookup. The
revised fixtures isolate the behaviors they name (URL eligibility and saved
research resumption after an upstream failure), checking exact accepted
URLs and that a resumed run has sources and does not fall back to legacy
generation. Production search rules were not relaxed.
