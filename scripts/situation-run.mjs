// Ask the running server for a situation run, as the board's "Run now" does: `node scripts/situation-run.mjs build|weekly`.
// Writes a request the scheduler's next tick (at most 10 minutes) takes, so the run happens INSIDE the server. Only on the
// laptop's database (axl_dev); prod has the button.
import 'dotenv/config'
import dns from 'node:dns'
import { MongoClient } from 'mongodb'

dns.setServers(['8.8.8.8', '1.1.1.1'])   // the laptop's resolver refuses SRV lookups
const kind = process.argv[2]
if (!['build', 'weekly'].includes(kind)) { console.error('build or weekly'); process.exit(1) }
if (process.env.DB_NAME !== 'axl_dev') { console.error('only on axl_dev'); process.exit(1) }
const client = await new MongoClient(process.env.MONGODB_URI, { family: 4 }).connect()
try {
    const w = client.db('axl_dev').collection('situation_watch')
    await w.updateOne({ _id: 'watch' }, { $set: { request: { kind, at: new Date().toISOString() } } }, { upsert: true })
    console.log(`asked for a ${kind} run on axl_dev`)
} finally { await client.close() }
