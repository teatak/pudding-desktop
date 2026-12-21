# Pudding 0.33.0

This release follows 0.32.0 and uses Core `619a4649`. The database schema is unchanged.

## Release Notes

### Find work from a single start tab

- Select + in the workspace to see your project, conversation tasks, recent work, favorites and Studio items. Search for a finished task or a recent page, or type a web address to open it.
- Select something already open in the conversation to jump to its tab. The start tab stays available and your tabs keep their order. New destinations open in the start tab itself.
- Close the last tab to hide the workspace. To keep all your tabs for later, collapse the workspace instead.
- Web pages keep their layout when you collapse the workspace into a small browser preview and open it again.

### Return to recent results

- Open a recent file, image or code change directly from the conversation. Reopening a review from the start tab keeps the selected file.
- Find documents, tables and widgets from other conversations in Studio and open them without sending a message.

### Review Git changes in Code mode

- Git status, diff and history queries now use the same approval and sandbox rules as other commands. A read-only review can still be followed by another assignment to the working agent.

## Verification

- 148 Web and 154 Electron tests passed, along with five focused Core tests for Git inspection, approval and diff handling.
- A disposable workspace restored project, file, browser and Studio selections across an upgrade from 0.32.0, restart, rollback and second upgrade.
- Apple Silicon Electron checks covered the start tab, Studio, local file navigation, browser links, workspace collapse, background page layout and screenshots.
- See the build receipt for final package validation. Windows ARM64 is cross-compiled on x64.
