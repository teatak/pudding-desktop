# Pudding 0.24.1

Based on 0.24.0, with Core pinned to `3e944cb2`. Both 0.24.0 and 0.24.1 use SQLite schema v75 with no database migration changes. Core history search tests passed for punctuated tokens, short literal terms, and FTS5 query repair.

## Release Notes

### Conversation history search

- Improved history search to handle punctuated tokens (such as version numbers, paths, and URLs), short literal terms (such as `C#` and two-character CJK queries), and malformed FTS5 queries without syntax errors.

### Seasonal decorations

- Added animated Christmas sleigh and New Year seasonal decorations to the conversation composer.
