// DOM helpers that also see inside shadow roots, which many newer video sites are built from.

const shadowRoots = new Set<WeakRef<ShadowRoot>>();
const rootListeners: ((root: ShadowRoot) => void)[] = [];

/** Must run before page scripts, so that closed shadow roots are seen too. */
export function watchShadowRoots(): void {
  const original = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = original.call(this, init);
    shadowRoots.add(new WeakRef(root));
    for (const listener of rootListeners) listener(root);
    return root;
  };
}

export const onShadowRoot = (listener: (root: ShadowRoot) => void) => void rootListeners.push(listener);

export function* roots(): Generator<Document | ShadowRoot> {
  yield document;
  for (const ref of shadowRoots) {
    const root = ref.deref();
    if (!root) shadowRoots.delete(ref);
    else if (root.host.isConnected) yield root;
  }
}

export function queryAll<E extends Element = Element>(selector: string): E[] {
  return [...roots()].flatMap((root) => [...root.querySelectorAll<E>(selector)]);
}

/** Parent element, stepping out of shadow roots. */
export function parentOf(el: Element): Element | null {
  if (el.assignedSlot) return el.assignedSlot;
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}

export function contains(outer: Element, inner: Element | null): boolean {
  for (let el = inner; el; el = parentOf(el)) if (el === outer) return true;
  return false;
}

export function hit(x: number, y: number): Element | null {
  let el = document.elementFromPoint(x, y);
  for (;;) {
    const root = el && [...roots()].find((r): r is ShadowRoot => r instanceof ShadowRoot && r.host === el);
    const inner = root?.elementFromPoint(x, y);
    if (!inner || inner === el) return el;
    el = inner;
  }
}

/** Null for something that is not an address. `URL.canParse` is missing before Chrome 120. */
export function parseUrl(address: string | null | undefined, base?: string): URL | null {
  if (!address) return null;
  try {
    return new URL(address, base);
  } catch {
    return null;
  }
}
