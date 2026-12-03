# OMEGA test evidence

Initial checkout: `47457678937566a43fe359a00d14b79362bbdcf1`.

- Added route-plan regression for “Теперь понял?” and RU/KK/EN equivalents. On
  the unchanged checkout the new test fails for the exact first prompt. The
  evidence router must keep the earlier subject but not search, translate, or
  carry an earlier PDF instruction into another export.
- Existing conversation baseline: 81/88; seven short follow-ups chose an
  incorrect action. This was present before the change, not an acceptance pass.
- Visual baseline: real Markdown renderer emitted an unrelated phase diagram
  for the supplied GPT Dots prompt and an unrelated image on “Теперь понял?”
  under synthetic conditions. This is not a reproduction against production.
- Continuity baseline: a direct retry POST with a stopped worker and persisted
  checkpoint could return HTTP 200 while starting no work. The owner-scoped
  route fixture distinguishes retrieval, execution and delivered status.

No production inference, real repository operations from test recipes, paid
calls, or deployments are counted here.

## Shared intent candidate

- `test:on-topic` passed with the RU/KK/EN understanding-check regression and
  positive controls for explicit follow-up work. Classification keeps the
  anchor, but web search, reference images and inherited file export stay off.
- `test:conversation-continuity` passed 88/88 (same fixture inventory as the
  81/88 baseline). Shared closed follow-up detection prevents short operations
  such as “Доделай”, “Қайта жаса” and “Неге?” from becoming public entity lookup.
- `test:domain-intelligence` and `test:live-intelligence` passed as **offline
  deterministic suites**, including the 37/37 chat reliability fixtures.
  Their names do not mean that live Flash/MAX ran.
