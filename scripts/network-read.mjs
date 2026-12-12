// STEP 1, READ, tried on dev (services/network/read.js; network-architecture.md §9). Nothing is stored.
//
//   node scripts/network-read.mjs --series-only            every active entity's measured series (no model call)
//   node scripts/network-read.mjs macro world S_10 ...     these entities' news and series (PAID: one web search call each)
import dns from 'node:dns'; dns.setServers(['8.8.8.8', '1.1.1.1'])
import 'dotenv/config'
import { read } from '../services/network/store.js'
import { readWeek } from '../services/network/read.js'
import { readSeries, measuredText } from '../services/network/series.js'

const args = process.argv.slice(2), week = new Date().toISOString().slice(0, 10)
const all = await read('entity', { active_until: null })
if (args.includes('--series-only')) {
    const r = await readSeries(all.flatMap(e => e.sources.series), week)
    console.log(measuredText([...r.measured.values()]))
    console.log(`\n${r.measured.size} series measured; gaps: ${r.gaps.join('; ') || 'none'}`)
    const named = all.filter(e => e.sources.series.length)
    console.log(`entities that name series: ${named.map(e => `${e.code} (${e.sources.series.length})`).join(', ')}`)
    process.exit(0)
}
const pick = all.filter(e => args.includes(e.code))
if (!pick.length) { console.error('name the entities, or --series-only'); process.exit(1) }
const r = await readWeek(pick, week, { byCode: new Map(all.map(e => [e.code, e])) })
for (const e of pick) {
    const x = r.read.get(e.code)
    console.log(`\n# ${e.name} (${e.kind}) ${x.window.from} → ${x.window.until}: ${x.articles.length} articles, ${x.measured.length} measures, gaps: ${x.gaps.join('; ') || 'none'}`)
    for (const a of x.articles.slice(0, 5)) console.log(`  ${a.published_at.slice(0, 10)} ${a.source}: ${a.title}`)
}
console.log(`\n$${r.cost_usd.toFixed(3)}`)
process.exit(0)
