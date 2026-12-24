/** How far from the end still counts as reading the newest message. */
const NEAR_END_PX = 48;

/**
 * Keep a scrolling conversation at its newest message, until the reader
 * scrolls up. A new `conversation` value (another thread, or a message the
 * reader just sent) returns to the end.
 */
export function followLatest(node: HTMLElement, conversation: string) {
  let following = true;
  const toEnd = () => {
    if (following) node.scrollTop = node.scrollHeight;
  };
  const onScroll = () => {
    following =
      node.scrollHeight - node.clientHeight - node.scrollTop < NEAR_END_PX;
  };
  node.addEventListener('scroll', onScroll, { passive: true });
  const content = new MutationObserver(toEnd);
  content.observe(node, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  // The dock was opened, or the composer changed height.
  const size =
    typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(toEnd);
  size?.observe(node);
  toEnd();
  return {
    update(next: string) {
      if (next === conversation) return;
      conversation = next;
      following = true;
      toEnd();
    },
    destroy() {
      node.removeEventListener('scroll', onScroll);
      content.disconnect();
      size?.disconnect();
    },
  };
}
