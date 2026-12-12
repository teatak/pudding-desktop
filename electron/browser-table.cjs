// Runs inside the observed document. Keep the row cursor independent of the
// number of buttons in a table. Reading a page never scrolls or clicks it.
function browserTable(page, index, offset, limit, keyword) {
  const tableSelector = 'table,[role=table],[role=grid],[role=treegrid]';
  const rowSelector = 'tr,[role=row]';
  const tables = page.query(tableSelector).filter(page.visible);
  const table = tables[index];
  const result = {index, count:tables.length, headers:[], rows:[], offset, totalRows:0};
  if (!table) {
    if (index) throw new Error('tableIndex outside loaded tables');
    return {table:result, nextOffset:null};
  }
  const value = cell => page.renderedText(cell, {excludeTables:true});
  const name = page.ariaName(table) || (table.caption && value(table.caption));
  if (name) result.name = name;

  // Store spanning cells as references so skipped rows need no text reads.
  let spans = [], header = true, group;
  for (const row of table.querySelectorAll(rowSelector)) {
    if (row.closest(tableSelector) !== table || !page.visible(row)) continue;
    const cells = Array.from(row.querySelectorAll('th,td,[role=cell],[role=columnheader],[role=rowheader],[role=gridcell]'))
      .filter(cell => cell.closest(rowSelector) === row && page.visible(cell));
    if (row.parentElement !== group) {
      group = row.parentElement;
      spans = [];
    }
    if (!cells.length && !spans.some(Boolean)) continue;
    const columns = [];
    spans.forEach((span, i) => {
      if (!span) return;
      columns[i] = span.cell;
      if (--span.remaining === 0) spans[i] = null;
    });
    let column = 0;
    for (const cell of cells) {
      while (columns[column]) column++;
      const width = cell.colSpan || 1;
      const height = cell.rowSpan === 0 ? Infinity : cell.rowSpan || 1;
      for (let i = 0; i < width; i++, column++) {
        columns[column] = cell;
        if (height > 1) spans[column] = {cell, remaining:height - 1};
      }
    }
    header = header && (group.tagName === 'THEAD' || cells.every(cell =>
      page.matches(cell, '[role=columnheader],th:not([scope=row],[scope=rowgroup],[role=rowheader])')));
    if (header) {
      columns.forEach((cell, i) => {
        const label = value(cell);
        const previous = result.headers[i];
        if (!previous || (label && previous !== label)) result.headers[i] = previous ? previous + ' / ' + label : label;
      });
      continue;
    }
    const take = result.totalRows >= offset && result.rows.length < limit;
    const values = (take || keyword) && Array.from(columns, cell => cell ? value(cell) : '');
    if (keyword && !keyword.test(values.join(' '))) continue;
    if (take) result.rows.push(values);
    result.totalRows++;
  }
  result.offset = Math.min(offset, result.totalRows);
  const next = offset + result.rows.length;
  return {table:result, nextOffset:next < result.totalRows ? next : null};
}

module.exports = { browserTable };
