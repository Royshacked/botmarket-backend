import { latestRun, readRun, listRuns, nodeHistory } from '../../services/situation/store.js'
import { buildScorecard } from '../../services/situation/scorecard.js'
import { overrideNode, reopenNode } from '../../services/situation/review.js'
import { runNow, manualStatus } from '../../services/situation/watch.js'
import { canSeeSituation } from '../../services/situation/access.js'
import { listThemes, proposeTheme, confirmTheme, dropTheme, MAX_LIVE } from '../../services/situation/themes.js'
import { listParts } from '../../services/situation/companyParts.js'
import { readNetworkFlags } from '../../services/situation/flags.js'
import { scenarioRead } from '../../services/situation/scenario.js'
import { makeHandle } from '../_shared/handle.util.js'
import { httpError } from '../../services/httpError.util.js'

const LOG    = '[situation:controller]'
const handle = makeHandle(LOG)
const RUN_ID = /^run_[0-9a-f-]{36}$/
const NODE_ID = /^node_[0-9a-f-]{36}$/

// The situation network's board (docs/design/situation-network.md §11.6). ONLY the allow-list (SITUATION_USERS: Roy and
// Marce during the forward test) — everyone else gets a 404, as if it did not exist. Overrides are Roy's: the admin.

/** The allow-list gate: off it, the routes do not exist. */
export function gate(req, res, next) {
    if (!canSeeSituation(req.user)) return res.status(404).json({ error: 'Not found' })
    next()
}

/** GET /api/situation/access → `{ ok }`: may this user see the board? (The one route off the gate.) */
export function getAccess(req, res) {
    res.json({ ok: canSeeSituation(req.user) })
}

/** GET /api/situation — the latest complete run, whole, and the run list. */
export const getLatest = handle('getLatest', async (req, res) => {
    const head = await latestRun()
    if (!head) return res.json({ run: null, runs: [] })
    const [run, runs] = await Promise.all([readRun(head.run_id), listRuns()])
    res.json({ ...run, runs, canOverride: req.user?.role === 'admin' })
})

/** GET /api/situation/runs/:id — one complete run, whole. */
export const getRun = handle('getRun', async (req, res) => {
    if (!RUN_ID.test(String(req.params.id))) throw httpError(400, 'not a run id')
    const run = await readRun(req.params.id)
    if (!run) throw httpError(404, 'no such run')
    res.json(run)
})

/** GET /api/situation/nodes/:id/history — one node's numbers run by run. */
export const getNodeHistory = handle('getNodeHistory', async (req, res) => {
    if (!NODE_ID.test(String(req.params.id))) throw httpError(400, 'not a node id')
    res.json({ history: await nodeHistory(req.params.id) })
})

/** GET /api/situation/scorecard — the forward test against its declared rule. */
export const getScorecard = handle('getScorecard', async (req, res) => {
    res.json(await buildScorecard())
})

/** POST /api/situation/nodes/:id/override — Roy's numbers `{ p: { option: number } }` → a new run. Admin only. */
export const postOverride = handle('postOverride', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'overrides are the admin\'s')
    if (!NODE_ID.test(String(req.params.id))) throw httpError(400, 'not a node id')
    const p = req.body?.p
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw httpError(400, 'p is { option: number }')
    const r = await overrideNode(req.params.id, p, req.user.id ?? req.user._id)
    if (!r.ok) throw httpError(400, r.reason)
    res.json(r)
})

/** POST /api/situation/nodes/:id/reopen — Roy reopens a wrong answer, saying why. Admin only. */
export const postReopen = handle('postReopen', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'reopening is the admin\'s')
    if (!NODE_ID.test(String(req.params.id))) throw httpError(400, 'not a node id')
    const reason = String(req.body?.reason ?? '').trim()
    if (!reason) throw httpError(400, 'say why the answer is wrong')
    const r = await reopenNode(req.params.id, reason, req.user.id ?? req.user._id)
    if (!r.ok) throw httpError(400, r.reason)
    res.json(r)
})

/** GET /api/situation/run — what runs now, and the last manual run. Admin only. */
// HIS GRADES (prometheus-company-layer.md §8; step 8): his questions' Brier and calibration and his horizons against SPY —
// the admin's read.
export const getPrometheusGrades = handle('getPrometheusGrades', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, "the grades are the admin's")
    const { gradesCard } = await import('../../services/prometheus/grading.js')
    res.json(await gradesCard())
})

// THE SETUP ANALYST'S GRADES (proteus-setup-layer.md §6 7; step 6): his questions against the blind base rate, his setups
// against the blind setup, longs and shorts and scales apart — the admin's read.
export const getProteusGrades = handle('getProteusGrades', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, "the grades are the admin's")
    const { gradesCard } = await import('../../services/proteus/grading.js')
    res.json(await gradesCard())
})

// EVERY WRITER'S GRADES (one-source.md §2.8, step 1): every layer's questions on the one scorer, every writer's calls on
// the one summary — the admin's read.
export const getGrades = handle('getGrades', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, "the grades are the admin's")
    const { gradesCard } = await import('../../services/situation/grades.js')
    res.json(await gradesCard())
})

// THE EVENT REGISTER (state-chain.md §11.2): every dated event ahead, its questions, the gaps and their owners — the admin's read.
export const getEvents = handle('getEvents', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, "the event register is the admin's")
    const { readEvents } = await import('../../services/situation/events.js')
    res.json(await readEvents())
})

export const getRunStatus = handle('getRunStatus', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'running the network is the admin\'s')
    res.json(await manualStatus())
})

/** POST /api/situation/run — `{ kind: 'build' | 'weekly' }` started now; 202 once it has started. Admin only. */
export const postRun = handle('postRun', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'running the network is the admin\'s')
    const r = await runNow(req.body?.kind)
    if (!r.ok) throw httpError(409, r.reason)
    res.status(202).json({ ok: true, kind: r.kind })
})

// ─── THEMES (situation-network-layers.md §8.4): units parallel to the industries; the model proposes, Roy confirms ───
const THEME_CODE = /^T_[a-z0-9_]{1,24}$/

/** GET /api/situation/themes — every theme, proposed, live and dropped. */
export const getThemes = handle('getThemes', async (req, res) => {
    res.json({ themes: await listThemes(), max_live: MAX_LIVE })
})

/** GET /api/situation/companies — the company parts open or still running, their companies and questions (layers §8.6). */
export const getCompanies = handle('getCompanies', async (req, res) => {
    res.json(await listParts())
})

/** GET /api/situation/flags — the network's own flags of the latest week (layers §8.7). */
export const getFlags = handle('getFlags', async (req, res) => {
    res.json((await readNetworkFlags()) ?? { flags: [], as_of: null })
})

/**
 * POST /api/situation/scenario { node_id, option } — the scenario read: that branch taken as happened, everything scored
 * again, the chain in plain words (layers §8.7 2). Kept per head run and branch; a new read costs one cheap call.
 */
export const postScenario = handle('postScenario', async (req, res) => {
    const node_id = String(req.body?.node_id ?? ''), option = String(req.body?.option ?? '')
    if (!NODE_ID.test(node_id) || !/^[a-z0-9_]{1,40}$/.test(option)) throw httpError(400, 'a scenario needs a question (node_id) and one of its answers (option)')
    const r = await scenarioRead(node_id, option)
    if (!r.ok) throw httpError(400, r.reason ?? 'the scenario could not be read')
    res.json(r)
})

/** POST /api/situation/themes { name, note? } — a web search proposes its members and evidence (paid). Admin only. */
export const postTheme = handle('postTheme', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'naming a theme is the admin\'s')
    const name = String(req.body?.name ?? '').trim()
    if (!name || name.length > 60) throw httpError(400, 'a theme needs a name (60 characters at most)')
    const r = await proposeTheme({ name, note: req.body?.note ? String(req.body.note) : null, named_by: 'roy' })
    if (!r.ok) throw httpError(400, r.reason)
    res.json(r)
})

/** POST /api/situation/themes/:code/confirm { members? } — it goes live from the next run. Admin only. */
export const postThemeConfirm = handle('postThemeConfirm', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'confirming a theme is the admin\'s')
    if (!THEME_CODE.test(String(req.params.code))) throw httpError(400, 'not a theme code')
    const members = Array.isArray(req.body?.members) ? req.body.members.map(m => (typeof m === 'string' ? { symbol: m } : m)) : null
    const r = await confirmTheme(req.params.code, { members })
    if (!r.ok) throw httpError(400, r.reason)
    res.json(r)
})

/** POST /api/situation/themes/:code/drop — it leaves the network from the next run. Admin only. */
export const postThemeDrop = handle('postThemeDrop', async (req, res) => {
    if (req.user?.role !== 'admin') throw httpError(403, 'dropping a theme is the admin\'s')
    if (!THEME_CODE.test(String(req.params.code))) throw httpError(400, 'not a theme code')
    const r = await dropTheme(req.params.code)
    if (!r.ok) throw httpError(400, r.reason)
    res.json(r)
})
