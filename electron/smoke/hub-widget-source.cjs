const path = require("node:path");

// Match Hub's packager: legacy directories contain frozen public artifacts only.
function hubWidgetDirectory(hub, name) {
  return path.join(hub, "extensions", "widgets", name);
}
module.exports = { hubWidgetDirectory };
