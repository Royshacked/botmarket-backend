// The company questions' READ for the joined network (companyNet.js; situation-network-layers.md §8.9). Its own light
// module — the database and the logger only — so the test process can stub it (tests/setup.mjs) without loading the
// network's import chain: that chain reaches providers which capture their keys at load (fmp.price.provider), before a
// test file has set its own.

import { situationDb } from './sourceDb.js'
import { logger } from '../logger.service.js'

const LOG = '[situation.companyNet]'
export const PARTS = 'situation_company_parts', CNODES = 'situation_company_nodes'
/** The parts whose questions still run: open, and closed-and-running (their questions run on until answered). */
export const RUNNING = Object.freeze(['open', 'closed'])
export const EMPTY_NET = Object.freeze({ nodes: Object.freeze([]), links: Object.freeze([]) })
/** Proteus's questions in the network (proteus/network.js — state-chain.md §11.3): a price path, resolved by code on the
 *  bars. The spreads keep them; a reader of the COMPANY's questions (its case) leaves them out with NOT_PROTEUS. */
export const PROTEUS_BY = 'proteus'
export const NOT_PROTEUS = Object.freeze({ by: { $ne: PROTEUS_BY } })

const _deps = { db: () => situationDb() }
export function _setDeps(d) { Object.assign(_deps, d) }

/**
 * The company questions the main side spreads and scores beside it → `{ nodes, links }`: the running parts' live and
 * answered questions (answered: a path chosen, still a source), and their parts' links. Never throws: EMPTY_NET on a
 * failed read (logged), and the main side runs without them that time.
 */
export async function readCompanyNet(deps = _deps) {
    try {
        const db = await deps.db()
        const parts = await db.collection(PARTS).find({ status: { $in: [...RUNNING] } }, { projection: { _id: 0, key: 1, links: 1 } }).toArray()
        if (!parts.length) return EMPTY_NET
        const nodes = await db.collection(CNODES).find({ part: { $in: parts.map(p => p.key) }, status: { $in: ['live', 'resolved'] } }, { projection: { _id: 0, review: 0 } }).toArray()
        return { nodes, links: parts.flatMap(p => p.links ?? []) }
    } catch (err) {
        logger.warn(LOG, 'the company questions could not be read: the main side runs without them this time', err.message)
        return EMPTY_NET
    }
}
