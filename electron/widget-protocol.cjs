// Imported by desktop and smoke entrypoints before Electron becomes ready.
const { protocol } = require("electron");
protocol.registerSchemesAsPrivileged([
  { scheme: "pudding-widget", privileges: { standard: true, secure: true } },
  { scheme: "pudding-media", privileges: { standard: true, secure: true, stream: true } },
]);
