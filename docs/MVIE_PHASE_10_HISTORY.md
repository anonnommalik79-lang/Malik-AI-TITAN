# MVIE phase 10: Keep evidence attached to the answer that used it

During a cross-device sync or a server Flash save with the same message ID,
a replacement answer could inherit the original answer's sources and
execution metadata. On reopening the chat this could put an old source
under new text or incorrectly validate a visualization in the new answer.

Each completed assistant version keeps its own evidence. The previous
answer survives in versions, with its original citation order. Identical
snapshots still merge without losing their metadata, and ordinary stale
browser snapshots still cannot replace the server's complete Flash receipt.

Regression fixtures exercise the real authenticated account-state PUT and
GET paths backed by a fake store, and the actual Flash server save followed
by reopening through that same API. No provider calls or real accounts.
