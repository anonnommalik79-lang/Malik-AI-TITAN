# MVIE phase 12: Keyboard navigation for chart periods

The charts and dashboards exposed period buttons as tabs, but arrow keys did
not move focus or activate another period. Screen-reader clients also had no
tab/panel relation to identify the active data.

The shared period selector now has one Tab stop, Left/Right and Home/End,
and labels each panel from its tab. Click and touch still work. The current
period and per-period legend choices keep using the existing persisted state.
Single-period charts gain no extra navigation or keyboard stop.

The real Markdown Chromium fixture first reproduced the failed ArrowRight
navigation, then checks selection, focus and reload on six viewport widths.
It uses synthetic data and does not contact live providers.
