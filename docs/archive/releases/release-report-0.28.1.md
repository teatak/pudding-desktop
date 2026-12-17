# Pudding 0.28.1

This patch follows 0.28.0 and includes Desktop changes through `547766f6`. Core stays at `1a976c43`. There are no database, installer or update format changes.

## Release Notes

### Built-in browser

- Websites can no longer change the badge on Pudding’s app icon.
- When a page refreshes a button in place, the agent can find it again before clicking. If the button has changed or there is more than one match, the agent must check the page again.

### Conversations and projects

- Triple-click to select a paragraph without the Quote button getting in the way. Quoting a paragraph next to a tool result leaves the tool result out.
- Conversations stay at the latest message when you finish resizing the pane.
- Switching the primary project folder now moves the row smoothly without a sideways jump.

## Verification

The 57 focused Electron permission and page operation tests passed locally. The release build records platform checks separately.
