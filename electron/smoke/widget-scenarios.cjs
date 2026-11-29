// These native widget scenarios own their fixtures: start with no generic
// widgets, a closed library workspace, and renderer focus unless native input
// explicitly requests OS focus. Daemon mode is the only per-scenario difference.
module.exports = {
  "widget-catalog-updates": { mockDaemon: true },
  "widget-activation-recovery": { mockDaemon: true },
  "widget-ask": { mockDaemon: true },
  "widget-authoring-lifecycle": { mockDaemon: true },
  "widget-clipboard": { mockDaemon: true },
  "widget-code-edit": { mockDaemon: false },
  "widget-creation-recovery": { mockDaemon: true },
  "widget-data": { mockDaemon: true },
  "widget-development": { mockDaemon: false },
  "widget-errors": { mockDaemon: true },
  "widget-connection-guidance": { mockDaemon: true },
  "widget-hub": { mockDaemon: true },
  "widget-identity": { mockDaemon: true },
  "widget-interaction": { mockDaemon: false },
  "widget-notifications": { mockDaemon: false },
  "widget-pages": { mockDaemon: true },
  "widget-run-recovery": { mockDaemon: true },
  "widget-sharing-live": { mockDaemon: false },
  "widget-studio-interaction": { mockDaemon: true },
  "widget-system-notifications": { mockDaemon: true },
  "widget-uninstall": { mockDaemon: true },
};
