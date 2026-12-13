// THE SETUP'S SHAPE AND CODE'S CHECK (docs/design/proteus-setup-layer.md §4–§6; build step 4). Pure.
//
// Proteus hands in his QUESTIONS once a name (state-chain.md §11.3: never once a horizon) and, per BUY / SELL horizon of
// the trade (candidateLevels' horizons), a SETUP or none:
//   { questions: [...], horizons: [{ key, setup, why, scale, scale_why, short_why?, relation?, relation_why?, scenarios }] }
// Each question hangs off the house's questions it rests on (`of`, by their names H1, H2, … — checkOf): a report reaction
// off the report's EPS question; flat reaction odds against a confident house are refused without his reason.
// Every price is an ID from the candidates (§2: he never invents a number); a question's level is one of the prices the
// candidates name. Code completes it — the ids into prices, reward : risk, the expected value from HIS odds — and refuses:
//   - a horizon missing, unknown, or a HOLD;
//   - an id not among the candidates, a stop or target on the wrong side of the entry;
//   - a scenario whose EV — p(target first) × R:R to its first target − p(stop first) — is under +MIN_EV R (§6 1);
//   - a short without its reason (§6 4); dates outside today … the horizon's end; odds that do not add up;
//   - (2026-12-08, Roy) without his reason: a stop wider than the scale's normal one (stop_why — the profile's stop × σ),
//     a near-sure fill (FILL_SURE) on an entry FAR_SIGMA or more away over its wait (fill_why), a first target past the
//     trade's price target (target_why); and two scenarios on the same entry, stop and first target (one plan, one
//     scenario — never one per answer).
// The event exit is Prometheus's "breaks if" (§2), the time exit the horizon's end — both from the trade, not from him.

/** Answer ids: lower_snake. */
const KEY = /^[a-z0-9_]{1,40}$/
/** THE FOLLOW-UP RULE (the house's: an answer at FOLLOW_UP_MIN_P or more has a follow-up under it or its `ends`, at most
 *  MAX_DEPTH levels) — his own copy since 2026-12-13, his questions being the setup's, not the network's. */
export const FOLLOW_UP_MIN_P = 0.2, MAX_DEPTH = 4
import { stopRoom, awaySigma, sessionsBetween, px } from './levels.js'

export const SCALE_KEYS = Object.freeze(['short', 'swing', 'long', 'year'])
/** The least expected value a scenario keeps, in R (§6 1: +0.2R). */
export const MIN_EV = 0.2
// Questions a hand-in: the report and up to six of the company's other events each want a reaction (one-source.md §3.2).
// MAX_QUESTIONS is a GUARD (one-source.md §5b, 2026-12-07): 10× the old 7.
export const MAX_SCENARIOS = 4, MAX_QUESTIONS = 70, MAX_TARGETS = 2
/** A house question this confident (an answer's odds at least this) makes flat reaction odds a claim to explain (§11.3). */
export const HOUSE_CONFIDENT = 0.65
/** Reaction odds this close together (the largest − the smallest) are FLAT. */
export const FLAT_SPREAD = 0.1
/** How his answer leans on the house's: raises / lowers, small / medium / large (network.OF_SHIFT — one way, from the house's). */
export const OF_DIRECTIONS = Object.freeze(['raises', 'lowers'])
export const OF_STRENGTHS = Object.freeze(['small', 'medium', 'large'])
export const RELATIONS = Object.freeze(['alternatives', 'together'])
export const WHEN_KINDS = Object.freeze(['now', 'date', 'close'])
export const QUESTION_KINDS = Object.freeze(['first', 'reaction', 'calm', 'runup'])
/** The fixed answers of the fixed-answer kinds. `reaction` — the close on the day against the close before: over 1 ATR up /
 *  within / over 1 ATR down; `calm` — the ATR(14) back within 1.1× its normal by the date; `runup` (THE TIMING STEP, Roy
 *  2026-12-13: "so the BUY NOW or WAIT UNTIL… actually mean something") — from today's close to the close before a dated
 *  event: over its normal move up (1 ATR × √sessions) / within / over it down. */
export const FIXED_ANSWERS = Object.freeze({ reaction: ['up', 'within', 'down'], calm: ['yes', 'no'], runup: ['up', 'within', 'down'] })
export const SUM_TOLERANCE = 0.011
/** A fill chance this high on an entry this far (σ over its wait) is a claim to explain (fill_why) — a check, not a cap. */
export const FILL_SURE = 0.8, FAR_SIGMA = 0.5
/** How near a question's level must be to a candidate's price (a fraction of it). */
export const LEVEL_TOLERANCE = 0.001

const fin = Number.isFinite
const r2 = (x) => (fin(x) ? Math.round(x * 100) / 100 : null)
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`))
const str = (x, n = 1200) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, n) : null)
const p01 = (x) => fin(x) && x >= 0 && x <= 1

/** The prices a question may name on a horizon: every candidate's, the charts' swing points and the fall's ends. Pure. */
export function levelVocabulary(cands, h) {
    const out = [cands.close]
    for (const x of [...h.stops, ...h.targets, ...h.entries]) out.push(x.price)
    for (const f of Object.values(cands.charts ?? {})) {
        if (!f) continue
        out.push(f.last_swing_low?.price, f.last_swing_high?.price, f.fall?.from?.price, f.fall?.low?.price)
    }
    return [...new Set(out.filter(fin))]
}
/** The next weekday after an ISO date. Pure. */
export function nextWeekday(d) {
    let t = Date.parse(`${d}T12:00:00Z`) + 86400000
    while ([0, 6].includes(new Date(t).getUTCDay())) t += 86400000
    return new Date(t).toISOString().slice(0, 10)
}
/** THE FIRST CLOSE THAT HOLDS A REPORT (`{ date, hour }`, Finnhub's hour: bmo / dmh / amc / unknown): its own day's for one
 *  before the open or during the session; the next session's for one after the close — or of unknown hour (the first
 *  close that surely holds it). Holidays ignored. Pure. */
export function firstCloseAfter(report) {
    if (!report?.date) return null
    return report.hour === 'bmo' || report.hour === 'dmh' ? report.date : nextWeekday(report.date)
}
export const HOUR_WORDS = Object.freeze({ bmo: 'before the open', dmh: 'during the session', amc: 'after the close' })

const inVocab = (vocab, x) => fin(x) && vocab.some(v => Math.abs(v - x) <= LEVEL_TOLERANCE * v)

/** A plan's WORTH: its expected value × the chance it fills (a plan that never fills earns nothing). */
export function worthOf(ev, fill) { return fin(ev) && fin(fill) ? Math.round(ev * fill * 100) / 100 : null }
/** Expected value in R from his odds. Pure. */
export const evOf = (pTarget, rr, pStop) => (fin(pTarget) && fin(rr) && fin(pStop) ? Math.round((pTarget * rr - pStop) * 100) / 100 : null)

function checkQuestion(q, { today, ends, vocab, ids, report }) {
    const id = str(q?.id, 12)
    if (!id) return 'a question without an id'
    if (ids.has(id)) return `question ${id}: its id is used twice`
    ids.add(id)
    if (!QUESTION_KINDS.includes(q.kind)) return `question ${id}: kind must be one of ${QUESTION_KINDS.join(' / ')}`
    if (!str(q.text)) return `question ${id}: say the question in words (text)`
    if (q.kind === 'runup') {
        // The run-up to a dated event: code sets the day (the event's first close, as a reaction's); read up to the close before.
        if (q.report === true) {
            const first = firstCloseAfter(report)
            if (!first) return `question ${id}: no report date is known — a run-up needs a dated event`
            q.on = first
        }
        if (!isDay(q.on)) return `question ${id}: a run-up is to a DATED event — name it (event: EV…, or report: true); an event with no day set has no run-up to ask`
        if (q.on > ends) return `question ${id}: its event (${q.on}) is past your horizons' end ${ends}`
        if (q.on <= nextWeekday(today)) return `question ${id}: its event is the next session — there is no run-up to ask`
        q.by = q.on
    }
    if (!isDay(q.by) || q.by <= today || q.by > ends) return `question ${id}: \`by\` must be a date after ${today} and no later than the horizon's end ${ends}`
    const answers = Array.isArray(q.answers) ? q.answers : []
    if (answers.length < 2) return `question ${id}: at least two answers`
    const sum = answers.reduce((a, x) => a + (fin(x?.odds) ? x.odds : NaN), 0)
    if (!answers.every(x => p01(x?.odds)) || Math.abs(sum - 1) > SUM_TOLERANCE) return `question ${id}: each answer's odds between 0 and 1, adding up to 1 (they add up to ${r2(sum)})`
    const aIds = answers.map(x => str(x?.id, 12))
    if (aIds.some(x => !x) || new Set(aIds).size !== aIds.length) return `question ${id}: every answer needs its own id`
    // The network's one check takes lower_snake keys only (one-source.md §2.1): said here, not dropped there.
    if (aIds.some(x => !KEY.test(x))) return `question ${id}: answer ids are lower_snake — a–z, 0–9 and _ (${aIds.filter(x => !KEY.test(x)).join(', ')})`
    if (q.kind === 'reaction') {
        // The report's reaction: code sets the day — the first close that holds it (a report after the close is read the
        // next session; a model asked for "the close on the report's day" read the day before it, AVGO 2026-12-06).
        const first = firstCloseAfter(report)
        if (q.report === true) {
            if (!first) return `question ${id}: no report date is known — give \`on\` instead`
            q.on = first
        }
        // An event with no day set: read on the day its question is answered (one-source.md §3.2, Roy: "A") — no `on`.
        if (q.upon) return null
        if (!isDay(q.on) || q.on <= today || q.on > q.by) return `question ${id}: a reaction question needs \`on\` — the day whose close is read, after ${today}, no later than \`by\`${q.report === true ? ` (the report's first close is ${first})` : ''}`
        if (first && q.report !== true && q.on === report.date && first !== report.date) return `question ${id}: the report comes ${HOUR_WORDS[report.hour] ?? 'at an hour not known'} on ${report.date} — that day's close does not hold it; its first close is ${first}. Set report: true`
    }
    if (FIXED_ANSWERS[q.kind]) {
        const want = FIXED_ANSWERS[q.kind]
        if (aIds.length !== want.length || !want.every(w => aIds.includes(w))) return `question ${id}: a ${q.kind} question's answers are exactly ${want.join(' / ')}`
        return null
    }
    // first: each answer a close past a level on a chart; exactly one `none` (neither by the date).
    if (answers.filter(a => a.none === true).length !== 1) return `question ${id}: a "first" question has exactly one answer with none: true (neither by the date)`
    for (const a of answers) {
        if (a.none === true) continue
        if (!['day', 'week'].includes(a.chart) || !['over', 'under'].includes(a.dir)) return `question ${id} answer ${a.id}: chart day / week and dir over / under`
        if (!inVocab(vocab, a.level)) return `question ${id} answer ${a.id}: level ${a.level} is not a price the candidates name`
    }
    return null
}

/**
 * His `of` on one question against the house's questions (`house`: proteus/network.housePicture — `{ handle, node_id,
 * options: [{ key, p }] }`) → `{ ok, value: [{ node_id, handle, option, answer, direction, strength, why }] }` or `{ ok:
 * false, reason }`. A report reaction hangs off the report's EPS question when one is live (`eps`, its picture entry);
 * a reaction's flat odds (FLAT_SPREAD) against a house question it hangs off that is confident (HOUSE_CONFIDENT) are
 * refused without `house_why`. Pure.
 */
export function checkOf(q, house = [], { eps = null } = {}) {
    // The question his reaction must hang off: its event's (bindEvent), or — a report reaction — the report's EPS question.
    const need = q.kind !== 'reaction' ? null : q.event_node ? house.find(h => h.node_id === q.event_node) ?? null : q.report === true ? eps : null
    const out = []
    for (const o of Array.isArray(q.of) ? q.of : []) {
        const h = house.find(x => x.handle === o?.node)
        if (!h) return { ok: false, reason: `question ${q.id}: of — ${o?.node ?? '?'} is not one of the house's questions (${house.map(x => x.handle).join(', ') || 'none'})` }
        if (!h.options.some(x => x.key === o.option)) return { ok: false, reason: `question ${q.id}: of — ${h.handle} has no answer ${o.option} (${h.options.map(x => x.key).join(' / ')})` }
        if (!(q.answers ?? []).some(a => a.id === o.answer)) return { ok: false, reason: `question ${q.id}: of — ${o.answer} is not one of its answers` }
        if (!OF_DIRECTIONS.includes(o.direction) || !OF_STRENGTHS.includes(o.strength)) return { ok: false, reason: `question ${q.id}: of — direction ${OF_DIRECTIONS.join(' / ')}, strength ${OF_STRENGTHS.join(' / ')}` }
        // Once each (review 2026-12-07: a repeated pair doubled its pull).
        if (out.some(x => x.node_id === h.node_id && x.option === o.option && x.answer === o.answer)) return { ok: false, reason: `question ${q.id}: of — ${h.handle} ${o.option} → ${o.answer} given twice` }
        // `p0`: the house answer's chance as he wrote — what his tie moves from (network.oddsNow).
        out.push({ node_id: h.node_id, handle: h.handle, option: o.option, answer: o.answer, direction: o.direction, strength: o.strength, why: str(o.why, 300), p0: h.options.find(x => x.key === o.option)?.p ?? null })
    }
    const pct = (p) => Math.round(p * 100)
    if (need && !out.some(x => x.node_id === need.node_id)) {
        const opts = need.options.map(o => `${o.key} ${pct(o.p)}%`).join(' · ')
        return { ok: false, reason: q.report === true || need.event?.kind === 'report' ? `question ${q.id}: a reaction to the report hangs off its EPS question — of: ${need.handle} (${opts})` : `question ${q.id}: a reaction to "${need.event?.what ?? need.question}" hangs off its question — of: ${need.handle} (${opts})` }
    }
    if (q.kind === 'reaction' && out.length) {
        const ps = (q.answers ?? []).map(a => a.odds)
        const flat = Math.max(...ps) - Math.min(...ps) <= FLAT_SPREAD
        const sure = out.map(x => house.find(h => h.node_id === x.node_id)).filter(Boolean).flatMap(h => h.options).find(o => o.p >= HOUSE_CONFIDENT)
        if (flat && sure && !str(q.house_why)) return { ok: false, reason: `question ${q.id}: your reaction odds are flat (${ps.map(pct).join(' / ')}) while the house is ${pct(sure.p)}% on ${sure.key} — start from the house's view, or say why it does not move the reaction (house_why: e.g. a beat already priced in)` }
    }
    return { ok: true, value: out }
}

/**
 * His questions, once a name → `{ ok, value: [question] }` or `{ ok: false, reason }`: each checked (dates to the latest
 * horizon's end, levels any horizon's candidates name), then its `of`. Pure.
 */
export function checkQuestions(raw, { cands, today, report = null, house = [] }) {
    const qs = (Array.isArray(raw) ? raw : []).map(q => ({ ...q }))
    if (qs.length > MAX_QUESTIONS) return { ok: false, reason: `at most ${MAX_QUESTIONS} questions` }
    const ends = cands.horizons.map(h => h.ends_on).sort().at(-1)
    const vocab = [...new Set(cands.horizons.flatMap(h => levelVocabulary(cands, h)))]
    const ids = new Set(), same = new Set()
    const eps = house.find(h => h.event?.kind === 'report') ?? house.find(h => /EPS/.test(h.what ?? '')) ?? null
    const out = []
    for (const q of qs) {
        // Copies: the check sets a reaction's day (and its event) on them, never on his draft.
        const b = bindEvent(q, house, { report, eps })
        if (b) return { ok: false, reason: b }
        const e = checkQuestion(q, { today, ends, vocab, ids, report })
        if (e) return { ok: false, reason: e }
        const k = q.kind === 'reaction' ? (q.upon ? `reaction|upon:${q.upon}` : `reaction|${q.on}`) : q.kind === 'calm' ? `calm|${q.by}` : q.kind === 'runup' ? `runup|${q.on}` : null
        if (k && same.has(k)) return { ok: false, reason: `question ${q.id}: you ask that already (${k.replace('|', ' on ')}) — one question, once` }
        if (k) same.add(k)
        const of = checkOf(q, house, { eps })
        if (!of.ok) return of
        const u = checkUnder(q, out)
        if (u.reason) return { ok: false, reason: u.reason }
        out.push({ id: q.id, kind: q.kind, ...(u.under ? { under: u.under } : {}), text: str(q.text), by: q.by, ...(q.on ? { on: q.on } : {}), ...(q.upon ? { upon: q.upon } : {}), ...(q.event_node ? { event: q.event_node } : {}), ...(q.event_what ? { event_what: q.event_what } : {}), ...(q.report === true ? { report: true } : {}),
            answers: q.answers.map(a => ({ id: a.id, odds: a.odds, ...(a.none ? { none: true } : a.chart ? { chart: a.chart, dir: a.dir, level: r2(a.level) } : {}), ...(str(a.ends, 240) ? { ends: str(a.ends, 240) } : {}) })),
            of: of.value, ...(str(q.house_why) ? { house_why: str(q.house_why, 600) } : {}) })
    }
    // EVERY EVENT within his horizons has his reaction (one-source.md §3.2; Roy, 2026-12-07: "any known event of the
    // company") — the report's included, when its EPS question is live.
    const missing = house.filter(h => h.event && eventDue(h.event, { today, ends, report }) && !out.some(q => q.kind === 'reaction' && q.event === h.node_id))
    if (missing.length) return { ok: false, reason: `every known event within your horizons needs your reaction question (kind reaction, \`event\`: its name) — missing: ${missing.map(h => `${h.handle} (${h.event.kind === 'report' ? 'the report' : h.event.what})`).join(', ')}` }
    // THE TIMING STEP (Roy, 2026-12-13): every DATED event within his horizons has his run-up too — whether waiting for it
    // costs the move is what times his entry. Not one on the next session (no run-up to ask), nor one with no day set.
    const dated = (h) => { const d = eventDay(h.event, report); return h.event.on || h.event.kind === 'report' ? d : null }
    const noRun = house.filter(h => h.event && eventDue(h.event, { today, ends, report }) && dated(h) && dated(h) > nextWeekday(today) && !out.some(q => q.kind === 'runup' && q.event === h.node_id))
    if (noRun.length) return { ok: false, reason: `every dated event within your horizons needs your run-up question too (kind runup, \`event\`: its name — or report: true) — missing: ${noRun.map(h => `${h.handle} (${h.event.kind === 'report' ? 'the report' : h.event.what})`).join(', ')}` }
    // FOLLOW-UPS (one-source.md §2.6 — "Proteus has follow ups as the rest"): every answer at 20%+ has a follow-up under it
    // or its `ends` (why none).
    const open = openOfMine(out)
    if (open.length) return { ok: false, reason: `every answer of yours at 20% or more needs a follow-up question under it (under: "q1.up") or its \`ends\` — why nothing follows from it worth asking — open: ${open.map(o => `${o.q}.${o.answer} (${Math.round(o.odds * 100)}%)`).join(', ')}` }
    return { ok: true, value: out }
}

/**
 * A question's `under` ("q1.up", or { q, option }) against his questions checked before it (`out`: parents first) →
 * `{ under }` (null: none) or `{ reason }`. At most MAX_DEPTH levels (the follow-up rule above). Pure.
 */
export function checkUnder(q, out = []) {
    if (q.under == null || q.under === '') return { under: null }
    const [qid, option] = typeof q.under === 'string' ? q.under.split('.') : [q.under?.q, q.under?.option]
    const p = out.find(x => x.id === str(qid, 12))
    if (!p) return { reason: `question ${q.id}: under — ${q.under} names no question of yours written before it (q….answer — a follow-up comes after its question)` }
    if (!p.answers.some(a => a.id === option)) return { reason: `question ${q.id}: under — ${p.id} has no answer ${option} (${p.answers.map(a => a.id).join(' / ')})` }
    let depth = 2
    for (let g = p.under; g; g = out.find(x => x.id === g.q)?.under) depth++
    if (depth > MAX_DEPTH) return { reason: `question ${q.id}: under — ${MAX_DEPTH} levels is the deepest a follow-up goes; end ${p.id}.${option} instead (its \`ends\`)` }
    return { under: { q: p.id, option } }
}

/** His questions' open branches (the follow-up rule above) — `{ q, answer, odds }`: an answer at FOLLOW_UP_MIN_P+ with no
 *  follow-up under it and no `ends`, on a question less than MAX_DEPTH levels deep. Pure. */
export function openOfMine(out = []) {
    const byId = new Map(out.map(q => [q.id, q]))
    const under = new Set(out.filter(q => q.under).map(q => `${q.under.q}|${q.under.option}`))
    const depth = (q) => { let d = 1; for (let g = q.under; g && d < 50; g = byId.get(g.q)?.under) d++; return d }
    return out.filter(q => depth(q) < MAX_DEPTH).flatMap(q => q.answers
        .filter(a => a.odds >= FOLLOW_UP_MIN_P && !a.ends && !under.has(`${q.id}|${a.id}`))
        .map(a => ({ q: q.id, answer: a.id, odds: a.odds })))
}

/** The day a reaction to an event is read (the first close that holds it), or — no day set — its deadline. Pure. */
export function eventDay(ev, report = null) {
    if (ev.kind === 'report') return firstCloseAfter(report?.date ? report : { date: ev.on, hour: null })
    return ev.on ? firstCloseAfter({ date: ev.on, hour: null }) : ev.by
}
/** An event his reaction is required on: after today, its day within his horizons. Pure. */
export const eventDue = (ev, { today, ends, report = null }) => { const d = eventDay(ev, report); return isDay(d) && d > today && d <= ends }

/**
 * A reaction tied to its EVENT (`event`: the house question's name, H…; or `report: true`) → an error text or null. Sets on
 * the copy: `event_node` (the house question it reacts to); a report event → `report: true` (its day the report's first
 * close, as before); a dated event → `on` its first close (an hour unknown: the next session's), `by` at least that day;
 * an event with no day → `upon` (read on the day its question is answered), `by` its deadline. Pure but for the copy.
 */
export function bindEvent(q, house = [], { report = null, eps = null } = {}) {
    if (q.event == null) {
        if (['reaction', 'runup'].includes(q.kind) && q.report === true) {
            if (eps) q.event_node = eps.node_id
            q.event_what = 'the results'
        }
        return null
    }
    if (q.kind !== 'reaction' && q.kind !== 'runup') return `question ${q.id}: only a reaction or a run-up question names an event (event)`
    const evs = house.filter(h => h.event)
    const h = evs.find(x => x.handle === q.event)
    if (!h) {
        const known = evs.map(x => `${x.handle} ${x.event.kind === 'report' ? 'the report' : x.event.what}`).join(', ') || 'none'
        const plain = house.some(x => x.handle === q.event && !x.event)
        return `question ${q.id}: event — ${q.event} is not one of the events (${known})${plain ? `; ${q.event} is a question, not an event — hang off it with \`of\`, and react to an EV… or the report (report: true)` : ''}`
    }
    q.event_node = h.node_id
    q.event_what = h.event.kind === 'report' ? 'the results' : str(h.event.what, 120) || 'the event'
    delete q.event
    if (h.event.kind === 'report') { q.report = true; return null }
    if (h.event.on) {
        q.on = eventDay(h.event)
        if (!isDay(q.by) || q.by < q.on) q.by = q.on
        return null
    }
    if (q.kind === 'runup') return `question ${q.id}: ${h.handle} has no day set — a run-up is to a dated event`
    delete q.on
    q.upon = h.node_id
    q.by = h.event.by
    return null
}

/** One horizon's hand-in → `{ ok, value }` or `{ ok: false, reason }`. `h` — candidateLevels' horizon; `qs` his checked
 *  questions (checkQuestions), the answers a scenario rests on. Pure. */
export function checkHorizon(d, h, { cands, today, qs = [] }) {
    const k = h.key
    const why = str(d?.why, 2000)
    if (!why) return { ok: false, reason: `${k}: say why (why)` }
    const base = { key: k, ends_on: h.ends_on, side: h.side, verdict: h.verdict, why }
    if (d.setup !== true) {
        if (d.setup !== false) return { ok: false, reason: `${k}: setup must be true or false` }
        return { ok: true, value: { ...base, setup: false, scenarios: [] } }
    }
    if (!SCALE_KEYS.includes(d.scale)) return { ok: false, reason: `${k}: scale must be one of ${SCALE_KEYS.join(' / ')}` }
    if (d.scale !== h.default_scale && !str(d.scale_why)) return { ok: false, reason: `${k}: you read it on the ${d.scale} scale, not the default ${h.default_scale} — say why (scale_why)` }
    if (h.side === 'short' && !str(d.short_why)) return { ok: false, reason: `${k}: a short setup needs its reason (short_why) — a SELL gets a short only when the case calls for one` }
    const sg = h.side === 'short' ? -1 : 1
    const byId = (list, id) => list.find(x => x.id === id)
    const vocab = levelVocabulary(cands, h)
    const sc = Array.isArray(d.scenarios) ? d.scenarios : []
    if (!sc.length || sc.length > MAX_SCENARIOS) return { ok: false, reason: `${k}: a setup has 1 to ${MAX_SCENARIOS} scenarios (none at all → setup: false)` }
    if (sc.length > 1 && (!RELATIONS.includes(d.relation) || !str(d.relation_why))) return { ok: false, reason: `${k}: with several scenarios say how they relate — relation (${RELATIONS.join(' / ')}) and relation_why` }
    const out = [], seen = new Set(), plans = new Map()
    for (const s of sc) {
        const id = str(s?.id, 12)
        if (!id || seen.has(id)) return { ok: false, reason: `${k}: every scenario needs its own id` }
        seen.add(id)
        const at = `${k} scenario ${id}`
        if (!str(s.label, 200)) return { ok: false, reason: `${at}: a label` }
        const E = byId(h.entries, s.entry), S = byId(h.stops, s.stop)
        if (!E) return { ok: false, reason: `${at}: entry ${s.entry} is not one of the candidates' (${h.entries.map(e => e.id).join(', ')})` }
        if (!S) return { ok: false, reason: `${at}: stop ${s.stop} is not one of the candidates' (${h.stops.map(x => x.id).join(', ')})` }
        if (!(sg * (E.price - S.price) > 0)) return { ok: false, reason: `${at}: stop ${S.id} (${S.price}) is not ${sg > 0 ? 'under' : 'over'} entry ${E.id} (${E.price})` }
        const tIds = Array.isArray(s.targets) ? [...new Set(s.targets)] : []
        if (!tIds.length || tIds.length > MAX_TARGETS) return { ok: false, reason: `${at}: 1 or ${MAX_TARGETS} targets` }
        const T = []
        for (const t of tIds) {
            const x = byId(h.targets, t)
            if (!x) return { ok: false, reason: `${at}: target ${t} is not one of the candidates' (${h.targets.map(y => y.id).join(', ')})` }
            if (!(sg * (x.price - E.price) > 0)) return { ok: false, reason: `${at}: target ${t} (${x.price}) is not ${sg > 0 ? 'over' : 'under'} the entry (${E.price})` }
            T.push(x)
        }
        T.sort((a, b) => sg * (a.price - b.price))
        // One plan, one scenario: two on the same levels are the same order (GEVO 2026-12-08: one per answer of his).
        const plan = `${E.id}|${S.id}|${T[0].id}`
        if (plans.has(plan)) return { ok: false, reason: `${at}: the same entry, stop and first target as scenario ${plans.get(plan)} — one plan is one scenario; keep one and rest it on the answer you think likelier` }
        plans.set(plan, id)
        // A stop wider than the scale normally gives (the profile's stop × the stock's σ there), from the entry.
        const room = stopRoom(cands.sigma, d.scale, h.side), width = Math.abs(1 - S.price / E.price)
        if (room != null && width > room && !str(s.stop_why)) return { ok: false, reason: `${at}: stop ${S.id} is ${r2(width * 100)}% from the entry — wider than the ${d.scale} scale normally gives (${r2(room * 100)}%). Say why this case needs it (stop_why), or choose a nearer stop or another scale` }
        // A first target past the trade's price target.
        if (fin(h.pt) && sg * (T[0].price - h.pt) > 0.005 * h.pt && !str(s.target_why)) {
            // An entry already past the price target (a short's break under it — SPGI 2026-12-08): the whole plan runs beyond.
            const behind = sg * (h.pt - E.price) <= 0
            return { ok: false, reason: behind
                ? `${at}: its entry ${E.id} (${E.price}) is already past the trade's price target (${h.pt}) — the whole plan runs beyond the analyst's view; say why (target_why), or choose an entry short of it`
                : `${at}: its first target ${T[0].id} (${T[0].price}) is past the trade's price target (${h.pt}) — say why (target_why), or aim at or inside it` }
        }
        // When it arms.
        const w = s.when ?? { kind: 'now' }
        if (!WHEN_KINDS.includes(w.kind)) return { ok: false, reason: `${at}: when.kind must be one of ${WHEN_KINDS.join(' / ')}` }
        if (!isDay(s.valid_until) || s.valid_until <= today || s.valid_until > h.ends_on) return { ok: false, reason: `${at}: valid_until — the day an unfilled order is withdrawn, after ${today} and no later than ${h.ends_on}` }
        if (w.kind === 'date' && (!isDay(w.on) || w.on <= today || w.on >= s.valid_until)) return { ok: false, reason: `${at}: when.on — the day it arms, after ${today} and before valid_until` }
        if (w.kind === 'close' && (!['day', 'week'].includes(w.chart) || !['over', 'under'].includes(w.dir) || !inVocab(vocab, w.level))) return { ok: false, reason: `${at}: when — a close on chart day / week, dir over / under, at a level the candidates name` }
        // Already true at today's close: it would arm on the next session and wake him again each day (review 2026-12-06).
        // A weekly wait: only when the last close is a week's last (a Friday) — midweek the week is not closed yet.
        const weekShut = w.chart !== 'week' || new Date(`${cands.as_of ?? today}T12:00:00Z`).getUTCDay() === 5
        if (w.kind === 'close' && weekShut && (w.dir === 'over' ? cands.close > w.level : cands.close < w.level)) return { ok: false, reason: `${at}: a close ${w.dir} ${w.level} is already true at today's close (${cands.close}) — it waits for nothing; use when.kind now, or another level` }
        if (w.kind !== 'now' && !str(w.why)) return { ok: false, reason: `${at}: say why it waits (when.why)` }
        if (E.kind === 'now' && w.kind !== 'now') return { ok: false, reason: `${at}: "now" is today's close — a scenario that waits enters at a limit or on the break` }
        // The answer it rests on (a question of his, one of its answers).
        let rests = null
        if (s.answer != null) {
            const [qid, aid] = String(s.answer).split('.')
            const q = qs.find(x => x.id === qid)
            if (!q || !q.answers.some(a => a.id === aid)) return { ok: false, reason: `${at}: answer ${s.answer} is not one of your questions' (write it q1.up — your questions are at the top, once)` }
            rests = { question: qid, answer: aid }
        }
        // THE TIMING STEP (Roy, 2026-12-13): a plan resting on a DATED event (a reaction or run-up question of his with its
        // day) that gets in BEFORE it is an order for the event — it lapses by the session before (its fill read on that
        // close at the latest). To get in after the event, it arms on the event's day (when date). Code's, no exception.
        let before = null
        const rq = rests ? qs.find(x => x.id === rests.question) : null
        const evOn = rq && ['reaction', 'runup'].includes(rq.kind) && isDay(rq.on) && rq.on > today ? rq.on : null
        if (evOn && !(w.kind === 'date' && w.on >= evOn)) {
            if (s.valid_until >= evOn) return { ok: false, reason: `${at}: it rests on ${rq.id} (${rq.event_what ?? 'the event'}, read on ${evOn}) and gets in before it — an order for the event lapses before it: valid_until earlier than ${evOn}. To get in after it instead, arm on when date ${evOn} or later` }
            before = { on: evOn, what: rq.event_what ?? null }
        }
        // His odds, given a fill, and the EV.
        const o = s.odds ?? {}
        if (!p01(o.fill) || !p01(o.target_first) || !p01(o.stop_first) || o.target_first + o.stop_first > 1 + SUM_TOLERANCE) return { ok: false, reason: `${at}: odds — fill (the order fills by valid_until), and GIVEN a fill target_first and stop_first, each 0–1, the two at most 1 together (the rest: the time exit)` }
        const rr = T.map(t => {
            const risk = sg * (E.price - S.price), reward = sg * (t.price - E.price)
            return r2(reward / risk)
        })
        // A near-sure fill on an entry far away over its wait.
        const away = E.kind === 'now' ? null : awaySigma(cands.sigma, d.scale, { close: cands.close, price: E.price, sessions: sessionsBetween(today, s.valid_until) })
        if (o.fill >= FILL_SURE && away != null && away >= FAR_SIGMA && !str(s.fill_why)) return { ok: false, reason: `${at}: fill ${o.fill} on entry ${E.id} (${E.price}), ${away}σ from the close over its wait on the ${d.scale} scale — say why it is that sure (fill_why), or give the chance you hold` }
        const ev = evOf(o.target_first, rr[0], o.stop_first)
        if (!(ev >= MIN_EV)) return { ok: false, reason: `${at}: its expected value is ${ev}R (${o.target_first} × ${rr[0]} : 1 to ${T[0].id} − ${o.stop_first}) — under +${MIN_EV}R. Drop it, or choose other candidates` }
        out.push({
            id, label: str(s.label, 200),
            entry: { id: E.id, kind: E.kind, price: E.price, how: E.how, ...(E.chart ? { chart: E.chart } : {}) },
            stop: { id: S.id, price: S.price, chart: S.chart, assumed: S.assumed === true },
            targets: T.map((t, j) => ({ id: t.id, price: t.price, rr: rr[j] })),
            when: w.kind === 'now' ? { kind: 'now' } : { kind: w.kind, ...(w.kind === 'date' ? { on: w.on } : { chart: w.chart, dir: w.dir, level: px(w.level) }), why: str(w.why, 600) },
            // WORTH: the expected value with the fill counted — a wait's cost (2026-12-08: 76 of 108 plans were breaks, worth
            // +0.22R typical against a dip's +0.35R; the check never saw the fill). A fact shown back, never a gate.
            valid_until: s.valid_until, ...(before ? { before } : {}), odds: { fill: o.fill, target_first: o.target_first, stop_first: o.stop_first }, ev, worth: worthOf(ev, o.fill), rests_on: rests,
            ...(str(s.stop_why) ? { stop_why: str(s.stop_why, 600) } : {}), ...(str(s.fill_why) ? { fill_why: str(s.fill_why, 600) } : {}), ...(str(s.target_why) ? { target_why: str(s.target_why, 600) } : {}),
        })
    }
    return {
        ok: true,
        value: {
            ...base, setup: true, scale: d.scale, scale_why: str(d.scale_why), short_why: h.side === 'short' ? str(d.short_why) : null,
            relation: sc.length > 1 ? d.relation : null, relation_why: sc.length > 1 ? str(d.relation_why) : null,
            scenarios: out,
        },
    }
}

/**
 * THE SETUP GATE (mentor-house-setups.md; Roy, 2026-12-13): the trade as Proteus works it — only its horizons with a
 * verdict in `verdicts` (policy().setups: BUY for now), plus each horizon a user ASKED for (`asked`: [{ key, side }]) on
 * the user's side, its verdict read as that side's (a HOLD or a SELL the user trades against the house), matched on the
 * horizon's key and its end (`ends_on`). Pure.
 */
export function gatedTrade(trade, verdicts = ['buy'], asked = []) {
    if (!trade) return trade
    // An ask names the horizon by its key AND its end (keys are only positions: a revision's h2 can end elsewhere).
    const askOf = (h) => (asked ?? []).find(a => a?.key === h.key && ['long', 'short'].includes(a.side) && (!a.ends_on || !h.ends_on || a.ends_on === h.ends_on))
    const horizons = (trade.horizons ?? []).flatMap(h => {
        const a = askOf(h)
        if (a) return [{ ...h, verdict: a.side === 'short' ? 'sell' : 'buy', asked_by_user: true, house_verdict: h.verdict }]
        return verdicts.includes(h.verdict) ? [h] : []
    })
    return { ...trade, horizons }
}

/**
 * His whole hand-in against the candidates → `{ ok, value: { questions, horizons } }` or `{ ok: false, reason }`. His
 * questions once (checkQuestions, against the house's: `house`); every candidate horizon answered once; the trade's
 * event exit ("breaks if") and time exit carried in from the trade. Pure.
 */
export function checkSetups(draft, { cands, trade, today, report = null, house = [] }) {
    const hs = Array.isArray(draft?.horizons) ? draft.horizons : []
    const per = hs.find(x => Array.isArray(x?.questions) && x.questions.length)
    if (per) return { ok: false, reason: `${per.key}: your questions go ONCE, at the top (questions) — never per horizon; a scenario on any horizon rests on them` }
    const qc = checkQuestions(draft?.questions, { cands, today, report, house })
    if (!qc.ok) return qc
    const want = cands.horizons.map(h => h.key)
    const got = hs.map(x => x?.key)
    const extra = got.filter(x => !want.includes(x))
    if (extra.length) return { ok: false, reason: `no such BUY / SELL horizon: ${extra.join(', ')} (yours: ${want.join(', ')} — a HOLD has no setup)` }
    const dup = got.filter((x, i) => got.indexOf(x) !== i)
    if (dup.length) return { ok: false, reason: `one setup per horizon: ${[...new Set(dup)].join(', ')} twice` }
    const missing = want.filter(x => !got.includes(x))
    if (missing.length) return { ok: false, reason: `every BUY / SELL horizon answered — a setup or setup: false — missing: ${missing.join(', ')}` }
    const out = []
    for (const h of cands.horizons) {
        const r = checkHorizon(hs.find(x => x.key === h.key), h, { cands, today, qs: qc.value })
        if (!r.ok) return r
        const th = (trade.horizons ?? []).find(x => x.key === h.key)
        out.push({ ...r.value, pt: th?.pt ?? null, event_exit: th?.breaks ?? null, time_exit: h.ends_on })
    }
    return { ok: true, value: { questions: qc.value, horizons: out } }
}
