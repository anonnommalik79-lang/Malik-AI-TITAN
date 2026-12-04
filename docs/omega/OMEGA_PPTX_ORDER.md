# OMEGA: presentation order in uploaded PPTX

In `8d3b80e`, the actual offline chat attachment router put a synthetic deck's
first and second slides in reverse, using file names instead of presentation
metadata. The ordered slide list now resolves only internal slide parts in the
same archive. Missing parts retain their positions; if order cannot be read,
file labels make the fallback explicit instead of claiming slide numbers.

`node scripts/verify-chat-pptx.mjs` invokes the real attachment route with a
benign reordered deck, a missing slide part, and a deck missing its manifest.
The fixture denies outbound networking. `npm run test:multimodal` includes it.
No embedded objects, comments, notes, image OCR, formatting or provider
understanding are verified by these tests.
