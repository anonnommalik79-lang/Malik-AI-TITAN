# MVIE phase 11: Preserve complete frames when the streaming connection breaks

A complete chat frame could be lost when the connection delivered it in the
same read as broken data later in the response. Splitting that same stream
across two reads preserved the already received answer text.

Production readers now consume completed SSE frames in order, before
attempting to decode the next line. Invalid or truncated text still fails
closed. The UI and background recovery retain the valid prefix; they never
report an interrupted answer as complete. A confirmed terminal event remains
terminal. Retrying recovery does not send the user request twice.

Regression coverage includes Flash/MAX recovery with mocked transport,
provider-side MAX, newline and Unicode boundaries, terminal and abort
handling, and bounded frames. No live model/provider or deployment was used.
