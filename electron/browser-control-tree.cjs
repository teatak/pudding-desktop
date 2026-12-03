// Runs in the observed document. Only controls on this page of results get an
// elementIndex. Their composed DOM ancestors supply context even on later pages.
function browserControlTree(page, nodes, offset) {
  const nativeRoles = {
    TABLE: 'table', TR: 'row', UL: 'list', OL: 'list', LI: 'listitem',
    NAV: 'navigation', MAIN: 'main', FORM: 'form', FIELDSET: 'group',
    DIALOG: 'dialog', IFRAME: 'iframe', FRAME: 'iframe',
  };
  const groupRoles = new Set([...Object.values(nativeRoles), 'grid', 'treegrid', 'region',
    'alertdialog', 'radiogroup', 'toolbar', 'menu', 'menubar', 'tablist', 'listbox', 'tree', 'treeitem']);
  const roleOf = el => {
    const role = el.getAttribute('role')?.trim().split(/\s+/)[0];
    if (role) return groupRoles.has(role) ? role : '';
    return nativeRoles[el.tagName] || '';
  };
  const nameOf = (el, role) => {
    const explicit = page.ariaName(el);
    if (explicit) return explicit;
    if (role === 'row' || role === 'listitem' || role === 'treeitem') return page.renderedText(el);
    const caption = el.caption || (el.tagName === 'FIELDSET' && el.querySelector(':scope > legend'));
    return (caption && page.renderedText(caption)) || el.getAttribute('title') || '';
  };

  const indices = new Map(nodes.map((el, i) => [el, offset + i]));
  const roots = new Map();
  for (const node of nodes) {
    const ancestors = [];
    for (let el = node; el; el = page.parent(el)) {
      if (indices.has(el) || roleOf(el)) ancestors.push(el);
      if (el === document.documentElement) break;
    }
    let branch = roots;
    for (const el of ancestors.reverse()) {
      if (!branch.has(el)) branch.set(el, new Map());
      branch = branch.get(el);
    }
  }
  const tree = [];
  function visit(branch, depth) {
    for (const [el, children] of branch) {
      const role = roleOf(el);
      const name = role && page.normalizeText(nameOf(el, role)).slice(0, 160);
      const node = {depth};
      if (role) node.role = role;
      if (name) node.name = name;
      if (indices.has(el)) node.elementIndex = indices.get(el);
      tree.push(node);
      visit(children, depth + 1);
    }
  }
  visit(roots, 0);
  return tree;
}

module.exports = { browserControlTree };
