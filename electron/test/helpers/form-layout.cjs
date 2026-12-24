// jsdom has no layout or hit testing. Give each form control a visible row.
function layoutFormControls(window) {
  const fields = Array.from(window.document.querySelectorAll('input, textarea, select, [contenteditable]'));
  fields.forEach((field, index) => {
    field.getBoundingClientRect = () => new window.DOMRect(10, 10 + index * 50, 200, 40);
  });
  window.document.elementFromPoint = (x, y) => fields.find(field => {
    const r = field.getBoundingClientRect();
    return field.isConnected && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
  }) || null;
}

module.exports = { layoutFormControls };
