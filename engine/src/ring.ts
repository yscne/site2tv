/** The visible focus highlight. It follows its element through scrolling and layout changes. */
export function createRing() {
  let box: HTMLElement | null = null;
  let target: Element | null = null;
  let frame = 0;

  function ensure(): HTMLElement {
    if (box?.isConnected) return box;
    box = document.createElement("s2tv-ring");
    box.style.cssText =
      "all:initial;position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;" +
      "border:3px solid #fff;border-radius:8px;box-shadow:0 0 0 3px rgba(0,0,0,.75),0 0 18px 4px rgba(0,0,0,.5);";
    (document.body ?? document.documentElement).append(box);
    return box;
  }

  function tick(): void {
    if (!target?.isConnected) return hide();
    const r = target.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) {
      if (box) box.style.display = "none";
      frame = requestAnimationFrame(tick);
      return;
    }
    const pad = 4;
    const left = Math.max(0, r.left - pad);
    const top = Math.max(0, r.top - pad);
    const style = ensure().style;
    style.display = "block";
    style.left = `${left}px`;
    style.top = `${top}px`;
    style.width = `${Math.min(innerWidth, r.right + pad) - left}px`;
    style.height = `${Math.min(innerHeight, r.bottom + pad) - top}px`;
    frame = requestAnimationFrame(tick);
  }

  function hide(): void {
    cancelAnimationFrame(frame);
    target = null;
    if (box) box.style.display = "none";
  }

  return {
    follow(el: Element): void {
      cancelAnimationFrame(frame);
      target = el;
      tick();
    },
    hide,
  };
}
