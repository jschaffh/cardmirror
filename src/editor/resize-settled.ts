/** How long the window must keep its size to count as settled. */
export const RESIZE_SETTLE_MS = 150;

/**
 * Call `fn` once the window has stopped being resized, instead of on
 * every step of a drag. For work that touches the whole document: until
 * the page has caught up with a step, the system fills the new part of
 * the window with the plain background color, which in dark mode is a
 * black bar beside the paper. Returns an unsubscribe.
 */
export function onWindowResizeSettled(fn: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onResize = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn();
    }, RESIZE_SETTLE_MS);
  };
  window.addEventListener('resize', onResize);
  return () => {
    window.removeEventListener('resize', onResize);
    if (timer !== null) clearTimeout(timer);
  };
}
