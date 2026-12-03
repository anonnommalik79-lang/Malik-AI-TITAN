# MVIE phase 6: Evidence-backed scatter plots

An explicit request in Russian, Kazakh, or English for a scatter plot can use
the existing sourced visual engine. A text-only or code-only instruction
continues to suppress generated visuals.

For sourced scatter, one read source must support every complete observation
with its named X and Y measurements, including named units, together in a
single row or observation. Independent mentions, unrelated measurements,
unread sources, multiple series, and flattened rows without clear boundaries
do not qualify. If evidence is insufficient, the useful response text
survives and the chart is dropped. This phase does not add data retrieval
or a new renderer. It does not infer measurements from missing rows.
User-supplied data and locally generated mathematical charts retain their
existing paths.

Regression coverage checks native and translated intent, complete paired
evidence, source status, units, cross-row pairing, source extraction, and
generic-block admission. Source matching does not prove the source itself
is correct. Support for preserving observations from arbitrary HTML or PDFs,
multiple series, and comprehensive live-provider evaluation is not part of
this change.
