# MVIE phase 5: coordinate maps without external lookups

In a new turn, ask “Построй карту по координатам:” and provide one line per point as `Name: latitude, longitude` in decimal WGS84 degrees. Equivalent explicit English and Kazakh headings are accepted. The map will not infer coordinates from place names, guess missing points, generate a road route or add any basemap tiles.

The signed bounded coordinate parser and local equirectangular diagram retain only user-provided points, handle the antimeridian and present the order of coordinates explicitly. Normalized repeated labels cannot name conflicting points. A model cannot attach different points: validated UI documents compare the payload one-for-one against the original request. Invalid input gets a format correction instead of a diagram. Points are selectable and the map supports zoom and fit-to-points in the same message. No third-party geocoder, maps API, external map request, or generated SVG code is used. Flash persists the answer through its normal account-scoped store. Native Flash/MAX and Browser Flash route this exact input without a model call.

Verified with parser/projection edge cases, route fixtures that fail on unexpected model calls, and real Markdown → browser rendering at 320, 375, 390, 430, 768 and 1440 pixels. Production and live authenticated accounts are not exercised.
