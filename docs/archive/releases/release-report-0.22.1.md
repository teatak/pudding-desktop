# Pudding 0.22.1

Based on 0.22.0 with Core pinned to `84f88060`. SQLite schema v74 adds a flag for stale context measurements. The migration clears stale estimates after compaction and preserves recorded usage totals. Focused checks passed for the usage panel, seasonal settings, and native context compaction.

## Release Notes

### Context usage

- The usage panel shows measured context occupancy and the estimate for the next message separately. The panel indicates when a measurement is unavailable.
- Compaction refreshes the context display and keeps the conversation’s usage totals.

### Seasonal decorations

- Hide the winter decorations from the composer or switch them back on in General settings.
- Refreshed the snowfall and winter decorations in the composer.
