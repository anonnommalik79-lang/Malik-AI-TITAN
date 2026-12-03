# MVIE phase 14: Respect explicit chart-only opt-outs

A direct instruction such as “Do not create a chart,” followed by a literal
dataset, used to produce a chart in both the local data compiler and the typed
UI validator. The presence of labelled numbers was mistaken for intent.

Recognised English, Russian and Kazakh chart-only opt-outs now suppress
standalone chart blocks in local fallbacks and typed/legacy Markdown rendering,
including legacy chart loading placeholders. Text and unrelated numeric
components remain. Quoted/chart-command examples do not toggle the guard;
a rejection of only a named subtype is not treated as a rejection of all charts.
This change is not a semantic interpreter for arbitrary negation or nested
chart-like content inside an unrelated chosen component.

Evidence: mocked Flash completion and persistence, validator tests, and the
real Markdown entry point in local Chromium for both chart formats and
unaffected data. No live model/provider or deployment was used.
