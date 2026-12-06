// Delete what the old coverage left in Mongo — docs/design/prometheus-company-layer.md §11 step 7 (Roy, 2026-12-05: "the
// old monitor and coverages die"; back up, then delete — every old coverage, none kept). What goes and what stays is
// services/migrations/oldCoverage.migration.js: the `coverage`, `coverage_tombstones`, `coverage_sync*` and `research_queue` collections
// dropped, `agent_contexts` of kind `coverage` deleted, the retired analyst cleared out of `sessions`; since 2026-12-06 (Roy:
// "only the new prometheus coverages exist") also `prometheus_calls` dropped and the old stamps cleared off `entities`, and
// his chat cards and lines deleted (`chat_messages` he sent, his rows in `session_messages`).
// Re-running it is safe: a collection already gone is skipped, a document already clean is not touched.
//
// Everything removed is written to backups/old-coverage-<db>-<stamp>.json first (backups/ is gitignored). DRY RUN by
// default: it prints the counts. Run it — on dev AND prod — only AFTER §11 step 6 has deployed: prod's old code syncs its
// coverage with dev's both ways every day (coverageSync), so a dev book emptied before the deploy is refilled from prod's.
//
//   node scripts/delete-old-coverage.mjs                        # local DB_NAME, dry run
//   node scripts/delete-old-coverage.mjs --apply
//   DB_NAME=test node scripts/delete-old-coverage.mjs           # prod's counts (show Roy before --apply)

import dns from 'node:dns'
import fs from 'node:fs'
import { getDb, getDbName, closeDb } from '../providers/mongodb.provider.js'
import { DROP, CONTEXTS, SESSION_FILTER, sessionPatch, ENTITY_FILTER, entityPatch, CHAT_CARDS, SESSION_CARDS } from '../services/migrations/oldCoverage.migration.js'

dns.setServers(['8.8.8.8', '1.1.1.1'])
const APPLY = process.argv.includes('--apply')

const db = await getDb()
const name = getDbName()
const names = new Set((await db.listCollections().toArray()).map(c => c.name))
const drop = DROP.filter(c => names.has(c))
const counts = {}
for (const c of drop) counts[c] = await db.collection(c).countDocuments()
counts.agent_contexts_coverage = names.has('agent_contexts') ? await db.collection('agent_contexts').countDocuments(CONTEXTS) : 0
const sessions = names.has('sessions') ? await db.collection('sessions').find(SESSION_FILTER).toArray() : []
const patches = sessions.map(d => ({ _id: d._id, ...sessionPatch(d) })).filter(p => p.update)
counts.sessions = patches.length
counts.sessions_floor_analyst = patches.filter(p => p.backup.floor).length
const entities = names.has('entities') ? await db.collection('entities').find(ENTITY_FILTER).toArray() : []
const ePatches = entities.map(d => ({ _id: d._id, status: d.status, ...entityPatch(d) })).filter(p => p.update)
counts.entities_old_stamps = ePatches.length
counts.entities_old_prev = ePatches.filter(p => 'research_basis_prev' in p.backup).length
// An open position whose OWN stamp is the old coverage's (not the copy kept beside his) would lose its basis.
counts.entities_old_stamps_open = ePatches.filter(p => 'research_basis' in p.backup && ['long', 'short'].includes(p.status)).length
counts.chat_cards = names.has('chat_messages') ? await db.collection('chat_messages').countDocuments(CHAT_CARDS) : 0
counts.session_cards = names.has('session_messages') ? await db.collection('session_messages').countDocuments(SESSION_CARDS) : 0
console.log(`[${name}]`, JSON.stringify(counts))

// An OPEN position stamped on the old coverage would lose its basis: the re-stamp (2026-12-05) gave every open one his, so
// one here means something changed — stop and look before deleting anything.
if (APPLY && counts.entities_old_stamps_open) throw new Error(`${counts.entities_old_stamps_open} open positions carry an old stamp — nothing deleted`)
if (APPLY) {
    const backup = { at: new Date().toISOString(), db: name, collections: {}, agent_contexts: [], sessions: [], entities: [], chat_cards: [], session_cards: [] }
    for (const c of drop) backup.collections[c] = await db.collection(c).find({}).toArray()
    if (counts.agent_contexts_coverage) backup.agent_contexts = await db.collection('agent_contexts').find(CONTEXTS).toArray()
    backup.sessions = patches.map(p => ({ _id: p._id, removed: p.backup }))
    backup.entities = ePatches.map(p => ({ _id: p._id, removed: p.backup }))
    if (counts.chat_cards) backup.chat_cards = await db.collection('chat_messages').find(CHAT_CARDS).toArray()
    if (counts.session_cards) backup.session_cards = await db.collection('session_messages').find(SESSION_CARDS).toArray()
    fs.mkdirSync('backups', { recursive: true })
    const file = `backups/old-coverage-${name}-${backup.at.replace(/[:.]/g, '-')}.json`
    fs.writeFileSync(file, JSON.stringify(backup))
    // The backup is read back before anything is removed: a short write deletes nothing.
    const back = JSON.parse(fs.readFileSync(file, 'utf8'))
    for (const c of drop) if (back.collections[c]?.length !== counts[c]) throw new Error(`backup of ${c}: ${back.collections[c]?.length} of ${counts[c]} — nothing deleted`)
    if (back.chat_cards.length !== counts.chat_cards || back.session_cards.length !== counts.session_cards) throw new Error('backup of the cards short — nothing deleted')
    console.log('backup:', file, `(${(fs.statSync(file).size / 1e6).toFixed(1)} MB)`)
    for (const c of drop) { await db.collection(c).drop(); console.log(`dropped ${c}`) }
    if (counts.agent_contexts_coverage) console.log(`deleted ${(await db.collection('agent_contexts').deleteMany(CONTEXTS)).deletedCount} coverage contexts`)
    for (const p of patches) await db.collection('sessions').updateOne({ _id: p._id }, p.update)
    if (patches.length) console.log(`cleared the analyst out of ${patches.length} sessions`)
    for (const p of ePatches) await db.collection('entities').updateOne({ _id: p._id }, p.update)
    if (ePatches.length) console.log(`cleared the old stamps off ${ePatches.length} entities`)
    if (counts.chat_cards) {
        const convs = [...new Set(backup.chat_cards.map(m => m.conversationId))]
        console.log(`deleted ${(await db.collection('chat_messages').deleteMany(CHAT_CARDS)).deletedCount} chat cards`)
        // A conversation's preview may have been one of his cards: re-preview it from its newest remaining message.
        for (const id of convs) {
            const last = await db.collection('chat_messages').find({ conversationId: id }).sort({ createdAt: -1 }).limit(1).next()
            await db.collection('chat_conversations').updateOne({ id }, { $set: { lastMessage: last ? String(last.content ?? '').slice(0, 120) : '', ...(last ? { lastMessageAt: last.createdAt } : {}) } })
        }
        console.log(`re-previewed ${convs.length} conversations`)
    }
    if (counts.session_cards) console.log(`deleted ${(await db.collection('session_messages').deleteMany(SESSION_CARDS)).deletedCount} session cards`)
} else console.log('dry run — pass --apply to delete')
await closeDb()
