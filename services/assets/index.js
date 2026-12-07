// THE ASSET REGISTRY (docs/design/one-source.md §4; build step 9): one descriptor per asset class, read here. Adding a
// class is a descriptor (and its data adapters) registered below — the mechanisms read what they need from it and never
// test what an instrument is. Today: the stock only.

import STOCK from './stock.js'

const CLASSES = new Map([[STOCK.CLASS, STOCK]])

/** The descriptor of a class (default: the stock), or null for a class not registered. */
export function assetOf(cls = STOCK.CLASS) {
    return CLASSES.get(cls) ?? null
}

/** The registered classes' names. */
export const assetClasses = () => [...CLASSES.keys()]

/** The class and id behind a covered name's part (`pro:…`) → `{ cls, id }`, or null. */
export function instrumentOfPart(part) {
    for (const a of CLASSES.values()) {
        const id = a.idOfPart(part)
        if (id) return { cls: a.CLASS, id }
    }
    return null
}

export { STOCK }
