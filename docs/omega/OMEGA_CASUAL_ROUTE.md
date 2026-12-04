# OMEGA: ordinary reactions are not search requests

A screenshot showed a typo-heavy compliment (“Аа маладец”) after a coding
reply. The bare public lookup accepted it as a subject, the actual shared
turn plan became research, and the lookup fallback asked where the user
had found the name. Both decisions reproduced in local tests against the
source before the fix.

A shared closed-turn classifier now recognizes typical short reactions,
thanks, praise and greetings in Russian, Kazakh and English. It keeps prior
topic context available to both Flash and MAX, without treating the current
message as a public entity, invoking sources/photos, or inheriting a
previous one-turn file request. It neither adds a model-classification
call nor rewrites text sent by the user.

The regression covers both model selections, fresh chat, explicit and
automatic Web toggles, preservation of the prior topic, and photo suppression.
It also preserves real current questions, bare known-name lookups, mixed
praise plus an explicit new web task, and praise plus a code correction.
Tests are offline and use the actual intent/freshness/visual planners. The
new build is not proven live until a post-deploy browser retest.
