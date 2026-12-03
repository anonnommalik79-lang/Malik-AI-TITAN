# Malik Visual Intelligence: explicit function plots

## What changed

- Flash and native MAX can attach an exact chart to the existing answer when the user directly requests a supported single-variable function plot and provides a valid expression (`y = ...` or `f(x) = ...`). Example: `Построй график y=1/x на [-2; 2]`. The note states the displayed x interval, not the full mathematical domain.
- The bounded compiler uses the existing expression parser/evaluator, never JavaScript. The chart uses 41 equally spaced x samples. Undefined/non-finite or off-scale results remain gaps. Supported affine/factorized denominator poles are kept as gaps even between samples or when factors cancel. Unsupported syntax declines to make a plot instead of guessing. This is not a general computer algebra system.
- Model prose still follows the existing path. Both routes add the computed graph after the main answer, without asking a second model for numbers. An already present visual or open code fence prevents duplicate/broken output. The flash content is saved by the existing turn store. Tables, controls and chart accessibility are the existing shared renderer, not a new UI engine.
- Existing prose survives the no-photo rule for legacy answer cards, and those cards cannot fetch an image around the shared presentation gate.

## Local evidence

- 259 Gen UI tests including deterministic polynomial/rational/function domain cases, real routing with Flash/MAX fixture responses, no duplicate visual and persistence controls.
- Chromium rendered the actual Markdown and Recharts SVG. The `1/x` path contains two separate subpaths, with no line through zero. Width/overflow checked at 320, 390, 768 and 1440 px.
- Local independent compiler benchmark, 300 mixed fixture calls: p50 about 0.20 ms, p95 about 0.62 ms. Not Render latency or overall chat latency.
- Engine supports a conservative formula subset; it does not add arbitrary simulations, model-generated JavaScript, implicit plots, general slider inference or a guarantee for every analytic discontinuity. Live account testing and production deployment are not covered here.
