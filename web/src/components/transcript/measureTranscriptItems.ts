import type { Virtualizer } from "@tanstack/react-virtual";

// Newly mounted rows already have their real heights in normal flow. Read them
// together, then publish one range/spacer update instead of flushing React for
// every above-viewport correction. The virtualizer still owns each correction.
export function measureTranscriptItems(
  virtualizer: Virtualizer<HTMLDivElement, HTMLDivElement>,
  elements: Iterable<HTMLDivElement>,
) {
  const measurements = Array.from(elements)
    .filter((element) => element.isConnected)
    .map((element) => ({
      element,
      index: virtualizer.indexFromElement(element),
      height: virtualizer.options.measureElement(element, undefined, virtualizer),
    }));
  if (!measurements.length) return false;

  const onChange = virtualizer.options.onChange;
  let changed = false;
  let adjusted = false;
  virtualizer.setOptions({
    ...virtualizer.options,
    onChange: (_instance, sync) => {
      changed = true;
      adjusted ||= sync;
    },
  });
  try {
    for (const { element, index, height } of measurements) {
      // Later corrections need the preceding rows' new starts/ends even though
      // React has not committed the batch's spacers yet.
      virtualizer.getVirtualItemForOffset(0);
      virtualizer.measureElement(element);
      virtualizer.resizeItem(index, height);
    }
  } finally {
    virtualizer.setOptions({ ...virtualizer.options, onChange });
  }
  if (changed) onChange(virtualizer, true);
  return adjusted;
}
