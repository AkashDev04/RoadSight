# Jurisdictions and automatic assignment

- Each municipality can have a boundary (MultiPolygon in PostGIS). Admin > Operations > Jurisdictions: find the official OpenStreetMap boundary by city name, draw one, use a radius circle, or upload GeoJSON. Preview before saving.
- New incidents are assigned to the **smallest active municipality boundary that covers the location**. Saving a boundary also assigns existing unassigned incidents inside it.
- Authorities see and act on their own incidents only. Incidents outside every boundary appear in the admin "Outside every boundary" list, where they can be assigned manually.
- People reporting see which municipality will receive the report when they pin a location.
- Boundaries from OSM are ODbL data (attribution shown). Check official boundaries with the municipality before relying on them for legal responsibility.
