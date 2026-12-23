// One viewport for text ranges and control ordering. Clip descendants in
// their own document coordinates, including inside scaled same-origin frames.
function browserViewport(page) {
  const clips = new WeakMap();
  // With an explicit frameID, the embedding frame is in the parent's coordinates.
  const rootFrame = window.frameElement;
  function childClip(el) {
    if (!el || el === rootFrame) return viewport.bounds;
    if (!clips.has(el)) {
      const outer = childClip(page.parent(el));
      clips.set(el, outer && viewport.clip(outer, el, page.viewOf(el).getComputedStyle(el)));
    }
    return clips.get(el);
  }
  const viewport = {
    bounds: {left: 0, top: 0, right: innerWidth, bottom: innerHeight},
    childClip,
    intersects(el) {
      const clip = childClip(page.parent(el));
      if (!clip) return false;
      const rect = page.localRect(el);
      return rect.width > 0 && rect.height > 0 && rect.right > clip.left && rect.bottom > clip.top &&
        rect.left < clip.right && rect.top < clip.bottom;
    },
    clip(parent, el, style) {
      const frame = page.matches(el, 'iframe,frame');
      const clipX = frame || (style.overflowX || style.overflow || 'visible') !== 'visible';
      const clipY = frame || (style.overflowY || style.overflow || 'visible') !== 'visible';
      if ((!clipX && !clipY) || style.display === 'contents' || el === page.property(el, 'ownerDocument').scrollingElement ||
          (!frame && style.display === 'inline')) return parent;
      const rect = page.localRect(el);
      const sx = el.offsetWidth ? rect.width / el.offsetWidth : 1;
      const sy = el.offsetHeight ? rect.height / el.offsetHeight : 1;
      const x = rect.left + el.clientLeft * sx, y = rect.top + el.clientTop * sy;
      const left = clipX ? Math.max(parent.left, x) : parent.left;
      const top = clipY ? Math.max(parent.top, y) : parent.top;
      const right = clipX ? Math.min(parent.right, x + el.clientWidth * sx) : parent.right;
      const bottom = clipY ? Math.min(parent.bottom, y + el.clientHeight * sy) : parent.bottom;
      if (right <= left || bottom <= top) return null;
      return frame ? {left: (left-x)/sx, top: (top-y)/sy, right: (right-x)/sx, bottom: (bottom-y)/sy}
        : {left, top, right, bottom};
    },
    read(range, clip) {
      // A single text node may span hundreds of screens. Bisect only ranges
      // crossing the viewport boundary, without changing the user's selection.
      const node = range.startContainer, value = node.data;
      function visible(start, end) {
        range.setStart(node, start);
        range.setEnd(node, end);
        const rect = range.getBoundingClientRect();
        if (!rect.width || !rect.height || rect.right <= clip.left || rect.bottom <= clip.top ||
            rect.left >= clip.right || rect.top >= clip.bottom) return '';
        const fitsX = rect.left >= clip.left && rect.right <= clip.right;
        if (fitsX && ((rect.top >= clip.top && rect.bottom <= clip.bottom) || range.getClientRects().length === 1)) {
          return value.slice(start, end);
        }
        let mid = Math.floor((start + end) / 2);
        if (mid > start && value.codePointAt(mid - 1) > 0xffff) mid++;
        if (mid <= start || mid >= end) return value.slice(start, end);
        return visible(start, mid) + visible(mid, end);
      }
      return visible(0, value.length);
    },
  };
  return viewport;
}

// Offsets count Unicode code points, as does the Core model preview. Never
// send the rest of a long document through CDP.
function browserPageText(page, viewport, limit, offset, mode, keyword, {linkFilter, mainOnly, wholeBlock, skipOverlap}) {
  const main = mainOnly && page.query('main,[role=main]').find(el =>
    page.property(el, 'ownerDocument') === document && page.visible(el));
  const hits = [];
  // Viewports and reads with links already walk the rendered tree. Leave
  // plain document reads on the native innerText path.
  const blocks = !keyword && (mode === 'viewport' || linkFilter) ? [] : null;
  let full = page.renderedText(main || document.body, {
    lines: true, viewport: mode === 'viewport' ? viewport : null, linkFilter, mainOnly,
    onBlock: wholeBlock ? value => { if (keyword.test(value)) hits.push(value); }
      : blocks ? (value, node) => blocks.push({value, node}) : null,
  });
  if (wholeBlock) {
    full = hits.join('\n\n');
  } else if (keyword) {
    // Each excerpt starts with its offset in the unfiltered text. Page through
    // the joined excerpts with the same code-point cursor as ordinary text.
    const excerpts = [];
    // Walk inline URLs in document order so a snippet can't start at
    // "ps://…" or drop the end of a post ID. Pagination still uses limit.
    const links = linkFilter ? full.matchAll(/<https?:\/\/[^\s<>]+>/g) : null;
    let link = links?.next().value;
    let start = -1, end = 0, sourceOffset = 0, previous = 0;
    const emit = () => {
      for (const character of full.slice(previous, start)) sourceOffset++;
      excerpts.push('[' + sourceOffset + '] ' + full.slice(start, end));
      previous = start;
    };
    for (const match of full.matchAll(new RegExp(keyword, 'giu'))) {
      let left = Math.max(0, match.index - 64);
      let right = match.index + match[0].length + 64;
      if (left && full.codePointAt(left - 1) > 0xffff) left--;
      if (full.codePointAt(right - 1) > 0xffff) right++;
      while (link && link.index < right) {
        const linkEnd = link.index + link[0].length;
        if (linkEnd > left) {
          left = Math.min(left, link.index);
          right = Math.max(right, linkEnd);
        }
        link = links.next().value;
      }
      if (left > end || start < 0) {
        if (start >= 0) emit();
        start = left;
      }
      end = Math.max(end, right);
    }
    if (start >= 0) emit();
    full = excerpts.join('\n');
  }
  // Only remove a contiguous prefix. The first changed or new item and
  // everything after it stay together, including their links and labels.
  const last = page.state.lastRead;
  const same = last && last.url === location.href && last.mainOnly === mainOnly && last.linkFilter === linkFilter;
  const readFrom = same && last.mode === mode && last.next === offset ? last.readFrom : offset;
  if (blocks) {
    let cursor = 0;
    for (const block of blocks) {
      block.start = full.indexOf(block.value, cursor);
      cursor = block.start + block.value.length;
    }
    if (skipOverlap && same && blocks.length) {
      const firstNew = blocks.find(({value, node}) => {
        const previous = last.seen.get(node);
        if (previous === value) return false;
        // A post partly above the viewport may show just its last lines.
        return !(previous?.endsWith(value) && node.nodeType === 1 &&
          page.localRect(node).top < viewport.childClip(page.parent(node)).top);
      });
      if (firstNew !== blocks[0]) offset = [...full.slice(0, firstNew?.start)].length;
    }
  }
  let textChars = 0, from = 0, start = 0, end = 0;
  for (const character of full) {
    if (textChars < readFrom) from += character.length;
    if (textChars < offset) start += character.length;
    if (textChars < offset + limit) end += character.length;
    textChars++;
  }
  const truncated = offset + limit < textChars;
  if (blocks) {
    // Keep just this read, keyed by actual nodes so two identical posts
    // remain distinct. A partially returned item is still unread.
    const seen = new WeakMap();
    for (const {node, value, start} of blocks) {
      if (node && start >= from && start + value.length <= end) seen.set(node, value);
    }
    page.state.lastRead = {url: location.href, mainOnly, linkFilter, mode, seen, readFrom, next: truncated ? offset + limit : null};
  } else {
    delete page.state.lastRead;
  }
  // Defer a partial last hit to the next page. A single oversized hit
  // still advances by the ordinary character budget.
  let next = offset + limit;
  if (truncated && hits.length > 1) {
    let boundary = 0, cut = 0;
    for (const hit of hits) {
      boundary += hit.length;
      if (boundary > end) break;
      if (boundary > start) cut = Math.min(boundary + 2, end);
      boundary += 2;
    }
    if (cut && cut < end) {
      end = cut;
      next = offset + [...full.slice(start, end)].length;
    }
  }
  return {
    text: full.slice(start, end), textChars, textMode: mode, textOffset: Math.min(offset, textChars),
    nextTextOffset: truncated ? next : null, truncated,
  };
}

module.exports = { browserPageText, browserViewport };
