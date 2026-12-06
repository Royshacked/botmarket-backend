// REBUILD THE STOCK PROFILES OF THE COVERED NAMES after an engine VERSION bump (2026-12-06, stockProfile VERSION 3).
// The Forecast view's company page reads STORED profiles only (situation/forecast.js → storedProfile): a bump leaves its
// "how it trades" empty for a name until something else rebuilds it. This builds them once — the names of the house
// analyst's live trades (Prometheus, read on the network's database rule) — into THIS process's database (DB_NAME).
// Run it against prod only AFTER the deploy that carries the new version: an older server still running would rebuild
// its own version over these.
//   node scripts/rebuild-stock-profiles.mjs                 # local DB_NAME, dry run: the names and what is stale
//   DB_NAME=test SITUATION_SOURCE_DB=axl_dev node scripts/rebuild-stock-profiles.mjs --apply   # prod: its trades live on dev
import dns from 'node:dns'
dns.setServers(['8.8.8.8', '1.1.1.1'])
import { getDbName, closeDb } from '../providers/mongodb.provider.js'
import { liveSymbols } from '../services/prometheus/store.js'
import { profileFor, isValid } from '../services/stockProfile.service.js'
import { VERSION } from '../services/stockProfile.engine.js'

const APPLY = process.argv.includes('--apply')
/** The scales Axl and the company page read (companyView TECH_SCALES). */
const SCALES = ['short', 'swing', 'long']
const PAUSE_MS = 400

const symbols = [...new Set((await liveSymbols()).map(s => String(s).toUpperCase()))].sort()
const { getDb } = await import('../providers/mongodb.provider.js')
const coll = (await getDb()).collection('stock_profiles')
const stale = []
for (const s of symbols) {
    // The cache's document is `{ symbol, ...entry, fetchedAt }` (mongoCache.util).
    const entry = await coll.findOne({ symbol: s })
    if (!SCALES.every(k => isValid(entry, k))) stale.push(s)
}
console.log(`[${getDbName()}] engine v${VERSION}: ${symbols.length} covered names, ${stale.length} without a valid profile`)
if (!APPLY) { console.log('dry run — pass --apply to build them'); await closeDb(); process.exit(0) }

let ok = 0
const failed = []
for (const s of stale) {
    try { await profileFor(s, { scales: SCALES }); ok++ } catch (err) { failed.push(`${s}: ${err.message}`) }
    await new Promise(r => setTimeout(r, PAUSE_MS))
}
console.log(`built ${ok} of ${stale.length}${failed.length ? `; failed ${failed.length}:\n  ${failed.join('\n  ')}` : ''}`)
await closeDb()
