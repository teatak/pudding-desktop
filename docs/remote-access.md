# Browser remote access

English · [简体中文](remote-access.zh-CN.md)

The desktop execution host supports macOS and Windows. Another computer or a phone uses its browser; it does not need a separate app.

## Choose an entry

Open **Settings → Remote access** in Pudding Desktop. Enable remote access, then enable LAN Direct, Relay, or both. Each has its own status, address and authorization code. Changing the relay configuration preserves the LAN listener. Closing an entry closes its connections; the master switch closes both. These actions do not cancel desktop tasks.

| Entry | Browser address | Requirements |
| --- | --- | --- |
| LAN Direct | `http://192.168.1.10:18443/d/{desktopID}/` | Same reachable trusted network and a concrete local IPv4 address |
| Relay | `https://relay.example.com/d/{desktopID}/` | Self-hosted public HTTPS relay, registered desktop credential, outbound WSS connectivity |

The desktop ID comes from core and survives restarts. Copy it from **Set up Relay** in the Relay card to register the relay. The entries use the same browser build and business APIs, with separate browser grants bound to their exact mode and origin. Open an entry explicitly; there is no discovery or automatic switching.

## Browser layout

Desktop and browser entries share the same application layout, conversation rail, draft composer and conversation components. Wide windows have a persistent conversation sidebar; narrow windows open the same rail as a drawer. New chat opens the shared draft page. Choose a desktop model and send the first message to create the conversation; use New chat under an existing project to associate it. Resizing preserves the current conversation and unsent draft.

All five left navigation entries remain available: conversations, Studio, scheduled tasks, apps and projects reuse the desktop pages and routes. The right workspace supports child conversations, project files, documents and tables. Collaboration clicks retain the parent and open the child on the right; only presented conversations own SSE subscriptions. Switching conversations leaves accepted work running on the desktop. The browser refreshes the conversation list every ten seconds and reconciles background completion with the exact canonical turn, clearing its running indicator without reopening an SSE connection.

Remote entry code handles pairing, cookie authentication and connection recovery. Desktop native services are mounted only in Electron. The gateway enforces operation- and resource-specific allowlists. Browser model selection reads the safe model directory and never fetches provider credentials or settings. The top-right **Browser options** menu contains language, appearance and **Sign out**. Browser conversation selection is independent of the desktop interface. Both network entries use the same pairing flow.

## LAN Direct

1. Turn on **Enable Remote Access** and **LAN Direct**. Each switch takes effect immediately. Pudding follows network changes automatically and displays the access address. The default port is 18443.
2. Once connected, generate an authorization QR code and scan it on the phone. On a Mac, Pudding uses the local hostname when available (for example, `my-mac.local`) and displays the current IP underneath.
3. If your phone cannot resolve the name, choose the IP option in the QR dialog and scan the new code. Each address requires its own pairing. The firewall and Wi-Fi must allow this port and peer access.

LAN traffic is unencrypted HTTP. Use a trusted local network; other devices able to observe the traffic can see authorization codes, browser credentials and conversation content. The desktop authorizes access when it generates the code; the phone connects with that code. This entry does not make the browser a secure context. Conversation IDs and retry keys use available browser randomness; transcript copy uses the browser's supported copy command when the asynchronous Clipboard API is unavailable.

## Self-hosted Relay

Choose **Set up Relay** in the Relay card for deployment, desktop registration and connection instructions, including a Desktop ID copy button.

Use the [relay deployment guide](https://github.com/teatak/pudding-relay/blob/main/README.md) to run the Go server with Docker and a public HTTPS reverse proxy. The relay is a separate open-source service; Cloudflare Workers are not required. Run one instance with its persistent registration volume.

The browser assets for both computers and phones are generated from this desktop repository:

```sh
npm --prefix web run build
```

The desktop installation includes this browser build. LAN Direct and Relay both obtain HTML, scripts, styles and fonts from the same desktop gateway; Relay forwards all `/d/{desktopID}/*` requests through its authenticated tunnel. `/`, `/index.html`, `/pair` and conversation deep links use the same HTML with an endpoint-specific base. Relay contains only its service and admin page, with no Pudding browser assets or desktop-build dependency.

The desktop build also produces `browser-build.json` with its source commit, protocol versions and entry checksum. Windows packaging validates this manifest in the build output, unpacked app and AppX; Relay does not consume it.

Updating Pudding updates its remote browser UI; no relay rebuild or upgrade is needed for UI or business API changes while the tunnel protocol remains compatible. Each desktop supplies its own UI version. An offline desktop returns `503` for pages as well as APIs; Relay admin remains available. Existing relays that bundle a browser build need one relay upgrade to adopt this forwarding behavior. Registrations, credentials and browser grants are preserved.

1. Open `https://relay.example.com/admin`, select English or 简体中文, and enter the administrator secret.
2. Register the desktop ID shown in Pudding settings. Copy the one-time desktop credential.
3. In desktop Relay settings, enter the exact origin `https://relay.example.com` and this credential. Save and wait for **Connected**.
4. Create a Relay authorization code and open its address on the phone.

The desktop stores the relay credential through Electron safe storage (Windows DPAPI / macOS Keychain). It is never returned to the renderer after saving. An empty credential field preserves the saved value. The relay stores its digest; it stores no conversation history. HTTPS/WSS protects each connection; the relay operator can inspect forwarded content, so use an operator you trust.

## Pair, use and revoke

The desktop owner authorizes access by selecting **Generate authorization QR** after reading its scope. The code expires after five minutes and works once. The phone scans it and taps **Connect**; no device-name entry or further desktop approval is needed. Connecting allows the browser to operate all exposed conversations and existing projects as the owner. Keep the QR/code private and only give it to your own device.

Desktop updates preserve paired browsers and the original expiry of their grants. The desktop supplies its compatible browser build through both LAN and relay. The gateway checks browser API compatibility separately from pairing.

Paired browsers can use all preset and custom ACP agents enabled on the computer. Agents enabled later also appear in the model picker without pairing again. Installation, sign-in, launch commands and environment variables stay on the computer.

After pairing over Relay or LAN, a main conversation can find and read other ordinary main conversations. In Work or Code mode it can also send them tasks and collect results. The receiving conversation keeps its own model, permissions and approval settings.

In a new or existing main conversation on Relay, tap the approval icon next to **+** in the composer to choose the approval mode. The choice applies to the same conversation on the computer and its child conversations. **Full access** allows file operations without approval and commands outside the sandbox. LAN Direct still supports individual approval requests. Configure the AI reviewer on the desktop.

The browser receives an HttpOnly, SameSite cookie, not the daemon startup token. Relay cookies also use Secure; LAN HTTP cookies cannot use Secure. The device list shows each browser’s entry and pairing time to distinguish generic names. A grant expires after 30 days. Closing the tab does not revoke it. Use **Sign out** in the browser's top-right menu or **Cancel pairing** next to the device in desktop settings; revocation also closes its active streams and rejects new requests. To use the other entry, pair it separately.

Browser capabilities are scoped by operation:

| Feature | Available in the browser | Managed on the computer |
| --- | --- | --- |
| Conversations | Create, select models/reasoning, stream, cancel/retry, attachments, questions, approvals, child workspace. Open the same assistant chat as on the computer from below New chat. | Assistant settings and deletion, rename/archive management and global model configuration |
| Studio | Create/edit documents and tables, restore versions, images/export, saved Widget source | Widget compilation and interactive runtime |
| Scheduled tasks | Create, edit, pause, delete, run now and view history | Operating-system notifications |
| Apps | Installed app descriptions, tool names and connection summaries | Install/remove, enable/disable, credentials and connection configuration |
| Project workspace | Authorized files, editing, resource previews, file operations, Git status/diffs | Add roots, permission configuration, Git commits/push/checkout, system terminal/file manager |

Browser and desktop conversation selection remain independent. Native file dialogs, continuous desktop control, voice, push and offline submission remain unavailable. AI tools execute on the computer with its existing permissions. Browser writes reuse core revision/idempotency checks. Signing out or revoking access clears in-memory conversation and Studio drafts.

The computer must remain awake with Pudding running. Lost SSE connections resume through the existing sequence contract; reloading reads canonical history. The relay does not replay uncertain submissions. A relay outage leaves LAN Direct usable when the LAN entry is reachable.

## Verification status

This revision passed 341/341 Web tests, 381/381 Electron tests, 33/33 focused storage/authorization checks and both builds. Both platforms passed 29 real HTTP GUI checks; Mac passed seven native navigation checks, and LAN/relay integration passed. Details are in the [bilingual implementation report](remote-access-implementation.md). Real phones, public cellular access and capacity measurements remain pending.
