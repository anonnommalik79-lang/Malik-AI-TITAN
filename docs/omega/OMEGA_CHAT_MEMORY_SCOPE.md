# OMEGA: keep expressly chat-only facts out of shared memory

Reproduced on Render revision `c89af25` as an anonymous guest on the public
site, using a synthetic project. A request beginning “Запомни только для
этого диалога” was echoed as a device memory save. The current chat correctly
followed “Теперь понял?”, but a new chat also returned the exact project
name without receiving it in that chat. This was within the same guest
session; it is not evidence of cross-account exposure.

The command parser previously classified every supported “remember …”
prefix as a durable save and bypassed a normal conversational turn. Explicit
chat-only/no-save qualifiers now leave the content in the current chat
without creating or editing a device memory. The prompt builder excludes
legacy memories that retain such a qualifier, without deleting or modifying
stored records. This covers tested Russian, English and Kazakh expressions;
it is not semantic data-loss prevention for arbitrary paraphrases.

Regression baseline: both ordinary conversation classification and browser
storage fixture failed against the reproduction. Candidate verifies write
rejection, legacy prompt suppression without storage modification, valid
long-term memory, and unchanged account isolation. Retest the guest path
in a fresh browser after deployment; offline fixtures are not live proof.
