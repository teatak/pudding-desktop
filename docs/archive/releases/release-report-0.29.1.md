# Pudding 0.29.1

This patch follows 0.29.0 and includes Desktop changes through `c630f296` and Core `c71026ff`. It introduces no database or workspace migration.

## Release Notes

### Set up local agents

- Install a local agent, then test the connection in Settings → Agent. Pudding checks the updated command search path, so you can find a newly installed tool without restarting the app.
- Follow the setup guide and copy sign-in commands. When a connection check finds that you need to sign in, the guide opens automatically.
- The model picker has fewer controls. Check agent capabilities in Settings → Agent and refresh models from the picker.

### Plan and review with Qoder CN

- On Macs that support the read-only project sandbox, choose Qoder CN as the lead model in a project handoff. It can plan the work, review the result and ask for revisions. You can also keep using it as the executor.

### Select text in conversations

- Triple-click on either side of a file link icon to select and quote the entire paragraph.

## Verification

On Apple silicon, 57 settings tests, 39 model picker checks with simulated agents and six transcript selection checks passed. The picker kept the selected executor when switching the lead to Qoder CN and respected execution-only catalogs. The release-mode Core snapshot matched the lock. See the build receipt for platform checks.
