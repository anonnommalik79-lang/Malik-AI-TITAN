# MVIE phase 13: Reject misleading samples of fast oscillations

With 41 uniformly spaced x values, the deterministic plot of
`sin(40*pi()*x)` on [0,1] appeared practically flat even though the
function reaches ±1 between ticks. A narrower interval resolves it.

The local compiler now estimates the phase-change rate for supported affine
sine/cosine components. Product/power checks also account for their possible
higher harmonics. It increases sample density inside the existing chart
point cap. If that cap is insufficient, it declines the misleading plot and
can suggest narrowing the interval while preserving text. Non-affine phases
that this local estimator cannot resolve are not advertised as solved.
Ordinary nonoscillatory plots retain their previous grid.

Tests reproduce the missing peak, check bounded oversampling and refusal,
and retain the existing real-domain, control and computed-value checks.
This is not a general-purpose numerical sampling theorem or live-model test.
