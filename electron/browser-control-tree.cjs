// Runs in the observed document. Only controls on this page of results get an
// elementIndex. Their composed DOM ancestors supply context even on later pages.
function browserControlTree(page, nodes, offset, limit, keyword) {
  const nativeRoles = {
    TABLE: 'table', TR: 'row', UL: 'list', OL: 'list', LI: 'listitem',
    NAV: 'navigation', MAIN: 'main', FORM: 'form', FIELDSET: 'group',
    DIALOG: 'dialog', IFRAME: 'iframe', FRAME: 'iframe',
  };
  const groupRoles = new Set([...Object.values(nativeRoles), 'grid', 'treegrid', 'region',
    'alertdialog', 'radiogroup', 'toolbar', 'menu', 'menubar', 'tablist', 'listbox', 'tree', 'treeitem']);
  const roleOf = el => {
    const role = page.attr(el, 'role')?.trim().split(/\s+/)[0];
    if (role) return groupRoles.has(role) ? role : '';
    return nativeRoles[page.property(el, 'tagName')] || '';
  };
  const nameOf = (el, role) => {
    const explicit = page.ariaName(el);
    if (explicit) return explicit;
    if (role === 'row' || role === 'listitem' || role === 'treeitem') return page.renderedText(el);
    const caption = el.tagName === 'TABLE' ? el.caption : el.tagName === 'FIELDSET' && el.querySelector(':scope > legend');
    return (caption && page.renderedText(caption)) || page.attr(el, 'title') || '';
  };

  if (keyword) {
    // Prefer matching controls within each record. A match on an order
    // number instead returns its row's actions, in the original page order.
    const matches = new Set();
    const rows = new Map();
    for (const el of nodes) {
      if (keyword.test(page.property(el, 'tagName').toLowerCase()) || keyword.test(page.controlRole(el)) ||
          keyword.test(page.accessibleName(el)) || keyword.test(page.text(el)) ||
          keyword.test(page.attr(el, 'placeholder') || '')) matches.add(el);
      let row = page.parent(el);
      while (row && !['row', 'listitem', 'treeitem'].includes(roleOf(row))) row = page.parent(row);
      if (!row) continue;
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push(el);
    }
    for (const [row, children] of rows) {
      if (children.some(el => matches.has(el) && !page.matches(el, '[role=gridcell]'))) continue;
      if (keyword.test(page.ariaName(row)) || keyword.test(page.renderedText(row))) {
        for (const el of children) matches.add(el);
      }
    }
    // A delegated click handler can make the entire table look like a
    // matching control. Keep the specific targets and show the table as context.
    for (const el of matches) {
      for (let parent = page.parent(el); parent; parent = page.parent(parent)) matches.delete(parent);
    }
    nodes = nodes.filter(el => matches.has(el));
  }
  const totalElements = nodes.length;
  nodes = nodes.slice(offset, offset + limit);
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
  return {observedNodes: nodes, totalElements, controlTree: tree};
}

module.exports = { browserControlTree };
