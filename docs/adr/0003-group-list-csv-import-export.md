# CSV import/export for the Group list

The Group list (Groups + Clusters) is moved between machines and edited in Excel, so import/export uses one UTF-8 (BOM) CSV file with columns `url,name,notes,enabled,clusters` (a Group's Clusters joined by `|`, escaped as `\|` and `\\`). Fields are separated by `;` because Vietnamese Windows locale uses `;` as Excel's list separator, so double-clicking the exported file opens it in columns; import auto-detects `,`, `;` or tab. Import merges by normalized URL (adds new Groups, updates provided fields of existing Groups, never deletes absent Groups) and unions Cluster membership by Unicode case-insensitive name (never removes members); the UI previews the diff before applying.

## Considered Options

- **JSON only**: exact round-trip, but not editable in Excel and unfamiliar for hand-edited group lists.
- **Comma-separated CSV**: double-clicking the file in Vietnamese-locale Excel collapses all columns into one, because `,` is the decimal separator and `;` the list separator there.
- **Replace-all import**: simpler mental model, but a partial or mistaken file would delete Groups and Cluster memberships.
