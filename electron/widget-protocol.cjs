// Imported by desktop and smoke entrypoints before Electron becomes ready.
const { protocol } = require("electron");
protocol.registerSchemesAsPrivileged([{ scheme: "pudding-widget", privileges: { standard: true, secure: true } }]);
