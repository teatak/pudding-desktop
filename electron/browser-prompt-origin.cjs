// A closing/detached frame can have no URL. Keep the prompt usable without
// displaying raw untrusted input as an origin or inventing a trusted site.
function promptOrigin(value) {
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? '' : origin;
  } catch { return ''; }
}
module.exports = {promptOrigin};
