# MVIE phase 7: Chart visibility across periods

Previously, charts and dashboards stored one global array of hidden series
names. The last-visible guard subtracted that entire array, including series
not present in the active period. A user could hide “North” in 2025, then
find that the valid “Retail” toggle appeared to do nothing in 2026.
A later period containing only “North” could restore with no visible data.

This change keeps saved visibility preferences separate for each period.
Legacy state is read as a fallback until a period gets its own filter.
Only visible series belonging to that period are counted; stale all-hidden
state restores all series. Each active chart keeps at least one series.

The browser fixtures use the actual Malik Markdown entry point, not a mock
chart. One checks the original toggle regression, the last-visible guard,
and reload for both charts and dashboards. The other checks scatter display,
valid source links, responsive layout, and plain-text fallback for invalid
pairs or unread sources. Run them with the optional QA dependencies used by
other browser fixtures (`MALIK_BROWSER_QA_DEPS`, `CHROMIUM_PATH`).
