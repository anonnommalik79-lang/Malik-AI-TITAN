# MVIE phase 8: Keep observation rows from web tables

The normal page reader deliberately flattens HTML into searchable text. The
scatter verifier correctly refused to join coordinates once table rows were
gone, even when the original page contained both measurements.

For an explicit scatter request, the existing direct HTML reader can now
add one bounded observation table to that page's citation. The existing
scatter verifier still checks the named axes, exact units, observation ID,
coordinate pair and that the source was read. A real pair remains bound to
the same original row. Routine search and non-scatter requests keep the
ordinary text reader. No raw HTML enters the citation or graph.

This supports simple, explicit three-column tables: observation ID, X with
units, Y with units. It intentionally withholds merged cells, duplicated IDs,
multiple eligible tables, synthetic examples, explicitly hidden data,
malformed rows and unsupported formats. It does not infer a relationship
from flattened text. No new parser dependency or network call was added.

The fixture runs the direct HTML reader against a simulated HTTP response,
keeps the citation through JSON serialization, and exercises the validation
used by the renderer. The fixture does not contact a live research provider.
