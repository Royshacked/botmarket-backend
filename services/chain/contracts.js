// Who receives a hand-off, and the sentence it opens on (unified-chat plan phase 5c, G3).
//
// The brief lives with the RECEIVER, not the sender — the inversion the client's contracts made, kept.
// The openers used to live in two panels (MentorPanel's "I want to work on a X trade…", AnalystPanel's
// queue prompt) and in Atlas's contract (briefCoverage); they are here now, the one place a chain turn's
// prompt is written. The hand-off message carries the text (what the receiver reads as the user turn) and
// the input (a seed the desk reads as data).

import { KIND } from './artifact.js'

const trimDot = (s) => (typeof s === 'string' ? s.trim().replace(/\.+$/, '') : '')

// Argus's single pick → Mentor (briefMentor) went with Argus on 2026-11-28 (forecast-view.md §7).

/**
 * Prometheus's read on the name Mentor is building, landed (mentorReads.service; argus-rework.md step 3). Written as the
 * user's turn, like every brief. A read AGAINST the trade is said plainly and the user asked once (Roy, 2026-11-11: the
 * user decides; Mentor does not refuse). No seed: the build is already on the table, and a seed would reset its lens.
 */
function briefMentorRead(artifact) {
    const r = artifact.items[0] ?? {}
    const on = `${r.ticker}${r.horizon ? ` for the ${r.horizon} trade` : ''}`
    if (r.state === 'failed') {
        return { text: `The analyst could not make a read on ${on}. Tell me in one line, and ask me once whether to build without it.`, input: {} }
    }
    if (r.against) {
        return { text: `The analyst's read on ${on} is in, and it is against the trade: ${trimDot(r.facts)}. Say so plainly in one line, as a warning the user may override — not a question of its own; the trade's one question stands.`, input: {} }
    }
    return { text: `The analyst's read on ${on} is in: ${trimDot(r.facts)}. Check the trade against it and carry on building.`, input: {} }
}

/** A research queue → Prometheus researches ONE name per turn, told what follows and what else is on the list. */
function briefAnalyst(artifact, index = 0) {
    const names  = artifact.items.map(c => c.ticker).filter(Boolean)
    const ticker = names[index]
    const rest   = names.slice(index + 1)
    const { bySector = [], sector = null, pool = [] } = artifact.context ?? {}
    const sleeve = bySector.find(s => s.names?.includes(ticker))?.sector ?? sector
    const cand   = artifact.items.find(c => c?.ticker === ticker) ?? {}
    const others = pool.filter(t => t !== ticker && !names.includes(t))
    const lines  = [`Research ${ticker} for coverage${sleeve ? ` — it is a candidate for the ${sleeve} sleeve` : ''}.`]
    if (rest.length)   lines.push(`This is one of ${names.length - index} from the same sleeve — ${rest.join(', ')} follow after it. Do ${ticker} only for now.`)
    if (others.length) lines.push(`Also on the list but not queued: ${others.join(', ')}. Only research one of those if the user asks.`)
    return { text: lines.join(' '), input: { seed: { ticker, sector: sleeve, thesis: cand.thesis ?? null, analysis: cand.analysis ?? null } } }
}

/**
 * A finished research run → the words Atlas opens the allocation on. What it must carry is what did NOT
 * come back — Atlas reads the coverage itself, but cannot see an empty sleeve or a declined name.
 */
function briefPortfolio(artifact) {
    const { unfilled = [], declined = [], ready = [], decide = false } = artifact.context ?? {}
    const group = (rows) => {
        const by = new Map()
        for (const r of rows) { const k = r.sector ?? ''; if (!by.has(k)) by.set(k, []); by.get(k).push(r.ticker) }
        return [...by].map(([sector, ts]) => `${ts.join(', ')}${sector ? ` (${sector})` : ''}`).join('; ')
    }
    const lines = [artifact.items.length ? `Coverage is in for ${group(artifact.items)}. Build from it.`
        // Covered is not the same as passing the school: a screen cannot make a covered name pass it, so a second screen
        // of the sleeve finds the same names (the Milestone A drive looped on it) — the ETF is the way out (§6 5c).
        : ready.length ? `Every name screened for ${ready.join(', ')} was ALREADY in coverage — nothing new was researched. Build those sleeves from get_coverage now; where fewer than about three pass the mandate's school, the sleeve takes its ETF (A NAME OR AN ETF) — do not screen it again.`
            : 'No coverage was initiated on this run.']
    if (unfilled.length) lines.push(`These sleeves came back with NOTHING screened: ${unfilled.join(', ')}.`)
    if (declined.length) lines.push(`Screened but NOT researched (no coverage initiated): ${group(declined)}.`)
    if (unfilled.length || declined.length) {
        lines.push(decide
            // "Decide for me" (the card): the choice is Atlas's — offering it to a user who said decide stalled the build.
            ? 'Do not fill those buckets from another sleeve\'s names. The user said "Decide for me": choose yourself — the sleeve\'s ETF, or its weight reallocated across the rest — and say in one line what you chose. Do not ask, and do not screen it again.'
            : 'Do not fill those buckets from another sleeve\'s names — say what is unfilled and give me the choice: widen the sleeve and re-screen, drop it, or reallocate its weight across the rest.')
    }
    return { text: lines.join(' '), input: {} }
}

/** The agent that receives an artifact: a kind has exactly one, a candidate list's depends on its use. */
export function receiverOf(artifact) {
    if (artifact?.kind === KIND.COVERAGE_SET) return 'portfolio'
    if (artifact?.kind === KIND.PROMETHEUS_READ) return 'mentor'
    // A candidate list is the research queue's (dormant); the single pick for Mentor was Argus's (deleted 2026-11-28).
    if (artifact?.kind === KIND.CANDIDATE_LIST) return artifact.context?.queued ? 'analyst' : null
    return null
}

/** The receiver's opening for this artifact (and, for a queue, this position in it). */
export function briefFor(artifact, { index = 0 } = {}) {
    const to = receiverOf(artifact)
    if (to === 'mentor')    return artifact.kind === KIND.PROMETHEUS_READ ? briefMentorRead(artifact) : null
    if (to === 'analyst')   return briefAnalyst(artifact, index)
    if (to === 'portfolio') return briefPortfolio(artifact)
    return null
}
