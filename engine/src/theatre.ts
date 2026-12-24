import { parentOf } from "./dom.ts";

/**
 * Fills the window with one element using CSS alone.
 * Needed when a site or its iframe does not permit real fullscreen.
 */
export function createTheatre() {
  let undo: (() => void)[] = [];

  function set(el: HTMLElement, styles: Record<string, string>): void {
    const before = el.getAttribute("style");
    for (const [name, value] of Object.entries(styles)) el.style.setProperty(name, value, "important");
    undo.push(() => (before === null ? el.removeAttribute("style") : el.setAttribute("style", before)));
  }

  function close(): void {
    for (const step of undo.reverse()) step();
    undo = [];
  }

  return {
    get isOpen() {
      return undo.length > 0;
    },
    open(target: HTMLElement): void {
      close();
      // Any of these on an ancestor would trap a fixed element inside it.
      for (let el = parentOf(target); el; el = parentOf(el)) {
        if (el instanceof HTMLElement) {
          set(el, {
            transform: "none", filter: "none", perspective: "none", contain: "none", "backdrop-filter": "none",
            "will-change": "auto", "container-type": "normal", overflow: "visible", "z-index": "2147483646", opacity: "1",
          });
        }
      }
      set(target, {
        position: "fixed", inset: "0", width: "100vw", height: "100vh", "max-width": "none", "max-height": "none",
        margin: "0", padding: "0", border: "0", "border-radius": "0", transform: "none",
        "object-fit": "contain", background: "#000", "z-index": "2147483646",
      });
    },
    close,
  };
}
