/** Keep just the active image and its two neighbours mounted, including at wrap-around. */
export function carouselWindow(count: number, current: number) {
  const offsets = count > 2 ? [-1, 0, 1] : count === 2 ? [0, current === 0 ? 1 : -1] : count ? [0] : [];
  const start = Math.max(0, Math.min(current - 4, count - 9));
  return {
    images: offsets.map(offset => ({ index: (current + offset + count) % count, offset })),
    controls: Array.from({ length: Math.min(count, 9) }, (_, i) => start + i),
  };
}
