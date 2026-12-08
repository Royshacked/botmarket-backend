// THE SCENARIO READ and THE NETWORK'S FLAGS (services/situation/scenario.js, flags.js; layers §8.7 2, Roy 2026-11-28).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixBranch, movedTargets, chainOf, scenarioNumbers, scenarioPrompt, scenarioRead, _setDeps as setScenario } from '../../services/situation/scenario.js'
import { weekBefore, moveFlags, jumpFlags, wokenFlags, belowFlags, heatFlags, flagsPrompt, weeklyFlags, moveBase, _setDeps as setFlags, MOVE_AT } from '../../services/situation/flags.js'

const opt = (key, p, effects = []) => ({ key, label: key[0].toUpperCase() + key.slice(1), p, effects })
const head = {
    run: { run_id: 'run_1', as_of: '2026-11-27' },
    nodes: [
        { node_id: 'n1', question: 'Does the Fed hike?', status: 'live', resolve_by: '2026-12-09', options: [opt('hike', 0.2, [{ code: 'HOME', direction: 'down', bucket: 'large', starts: 'now' }, { code: 'M_IWM', direction: 'down', bucket: 'medium', starts: 'now' }]), opt('hold', 0.8)] },
        { node_id: 'n2', question: 'Do mortgage rates top 7.5%?', status: 'live', given: { node_id: 'n1', option: 'hike' }, resolve_by: '2027-02-01', options: [opt('yes', 0.6, [{ code: 'HOME', direction: 'down', bucket: 'medium', starts: 'now' }]), opt('no', 0.4)] },
        { node_id: 'n3', question: 'Does the Fed cut in March?', status: 'live', given: { node_id: 'n1', option: 'hold' }, resolve_by: '2027-03-20', options: [opt('cut', 0.5, [{ code: 'HOME', direction: 'up', bucket: 'small', starts: 'now' }]), opt('no', 0.5)] },
        { node_id: 'n4', question: 'Does a recession start?', status: 'live', resolve_by: '2027-06-01', options: [opt('yes', 0.2), opt('no', 0.8)] },
    ],
    links: [{ link_id: 'l1', from: { node_id: 'n1', option: 'hike' }, to: { node_id: 'n4', option: 'yes' }, shift: 0.2 }],
    industries: [{ code: 'HOME', name: 'Homebuilding', level: 'sub_industry', p_win: 0.4, p_lose: 0.2 }, { code: 'M_IWM', name: 'Russell 2000 (IWM)', level: 'market', p_win: 0, p_lose: 0.2 }],
}

test('fixBranch: the branch resolved to its option, the follow-ups under its other answers dropped, its own follow-ups stand', () => {
    const f = fixBranch(head.nodes, 'n1', 'hike', '2026-11-27')
    const by = new Map(f.map(n => [n.node_id, n]))
    assert.deepEqual([by.get('n1').status, by.get('n1').resolved.option, by.get('n1').options.map(o => o.p)], ['resolved', 'hike', [1, 0]])
    assert.equal(by.get('n2').status, 'live')
    assert.equal(by.get('n3').status, 'dropped')
})

test('chainOf and scenarioNumbers: what the branch sets going, and what moves — homebuilders and small caps toward a loss', async () => {
    const c = chainOf(head, 'n1', 'hike')
    assert.deepEqual([c.followUps.map(f => f.node_id), c.links.map(l => l.question), c.effects.length], [['n2'], ['Does a recession start?'], 2])
    const r = await scenarioNumbers(head, 'n1', 'hike')
    assert.equal(r.ok, true)
    const home = r.moved.find(x => x.code === 'HOME'), iwm = r.moved.find(x => x.code === 'M_IWM')
    assert.equal(home.toward, 'lose')
    assert.ok(home.after.p_lose > 0.9, `homebuilding lose ${home.after.p_lose}`)
    assert.equal(iwm.toward, 'lose')
    assert.match(scenarioPrompt(r), /taken as HAPPENED[\s\S]*FOLLOW-UPS NOW STANDING \(1\)[\s\S]*Homebuilding: win/)
    assert.deepEqual(await scenarioNumbers(head, 'n9', 'x'), { ok: false, reason: 'no such open question in the network' })
})

test('movedTargets: only those that moved enough, most first, with the side they move toward', () => {
    const m = movedTargets([{ code: 'A', name: 'A', p_win: 0.2, p_lose: 0.2 }, { code: 'B', name: 'B', p_win: 0.3, p_lose: 0.1 }], [{ code: 'A', name: 'A', p_win: 0.5, p_lose: 0.1 }, { code: 'B', name: 'B', p_win: 0.32, p_lose: 0.1 }])
    assert.deepEqual(m.map(x => [x.code, x.toward, Math.round(x.shift * 100)]), [['A', 'win', 30]])
})

test('scenarioRead: kept per head run and branch — the second read is free; the writer failing keeps nothing', async () => {
    const store = new Map(); let calls = 0
    const db = { collection: () => ({ findOne: async (q) => store.get(q._id) ?? null, replaceOne: async (q, d) => { store.set(q._id, d) } }) }
    setScenario({ head: async () => head, db: async () => db, parts: async () => ({ parts: [], cnodes: [] }), payer: async () => null, system: () => 'S',
        call: async () => { calls++; return { data: { chain: 'A hike lifts mortgage rates; homebuilders lose.', watch: ['mortgage rates above 7.5%'] } } } })
    const a = await scenarioRead('n1', 'hike'), b = await scenarioRead('n1', 'hike')
    assert.deepEqual([a.cached, b.cached, calls, b.chain], [false, true, 1, 'A hike lifts mortgage rates; homebuilders lose.'])
    setScenario({ call: async () => { throw new Error('down') } })
    const c = await scenarioRead('n1', 'hold')
    assert.deepEqual([c.ok, c.chain, store.has('run_1|n1|hold')], [true, null, false])
    assert.match(c.gap, /not written/)
})

test('weekBefore: within the SAME network — the line back to its build; a young network compares with its build; a build with nothing (dev 2026-11-30: 62 moves across a build)', () => {
    const runs = [
        { run_id: 'w2', kind: 'weekly', as_of: '2026-12-14', parent_run_id: 'w1' }, { run_id: 'w1', kind: 'weekly', as_of: '2026-12-07', parent_run_id: 'b2' },
        { run_id: 'b2', kind: 'build', as_of: '2026-11-30', parent_run_id: 'old' }, { run_id: 'old', kind: 'weekly', as_of: '2026-11-23', parent_run_id: 'b1' },
        { run_id: 'b1', kind: 'build', as_of: '2026-11-16', parent_run_id: null },
    ]
    assert.equal(weekBefore(runs, { run_id: 'w3', kind: 'weekly', as_of: '2026-12-21', parent_run_id: 'w2' }).run_id, 'w2')
    assert.equal(weekBefore(runs, { run_id: 'w1x', kind: 'weekly', as_of: '2026-11-30', parent_run_id: 'b2' }).run_id, 'b2')       // younger than a week: its build
    assert.equal(weekBefore(runs, { run_id: 'b3', kind: 'build', as_of: '2026-12-21', parent_run_id: 'w2' }), null)
    assert.equal(weekBefore(runs, { run_id: 'e', kind: 'event', as_of: '2026-12-09', parent_run_id: 'w1' }).run_id, 'b2')           // w1 is 2 days old: back to the build, never 'old'
})

test('flags: the week before; a move of 15+ points with what moved it, called or not; jumps that reach wide; woken signposts; from below', () => {
    assert.equal(weekBefore([{ run_id: 'a', as_of: '2026-11-25' }, { run_id: 'b', as_of: '2026-11-20' }, { run_id: 'c', as_of: '2026-11-13' }], { run_id: 'x', as_of: '2026-11-27' }).run_id, 'b')
    const prevNodes = [{ node_id: 'n1', options: [{ key: 'hike', p: 0.1 }] }], nodes = [{ node_id: 'n1', status: 'live', question: 'Q', options: [{ key: 'hike', p: 0.3, effects: [{ code: 'A' }, { code: 'B' }, { code: 'M_SPY' }] }] }]
    const mv = moveFlags([{ code: 'HOME', name: 'Homebuilding', p_win: 0.2, p_lose: 0.2, paths: [] }], [{ code: 'HOME', name: 'Homebuilding', p_win: 0.2, p_lose: 0.2 + MOVE_AT + 0.05, paths: [{ node_id: 'n1', option: 'hike', question: 'Q', label: 'Hike', weight: -0.3 }] }], { prevNodes, nodes })
    assert.deepEqual([mv[0].toward, mv[0].called, mv[0].drivers.map(d => [d.option, Math.round(d.moved * 100), d.helps])], ['lose', false, [['hike', 20, false]]])
    assert.equal(moveFlags([{ code: 'X', p_win: 0.2, p_lose: 0.2 }], [{ code: 'X', p_win: 0.3, p_lose: 0.2 }]).length, 0, '10 points is not a big move')
    assert.deepEqual(jumpFlags(prevNodes, nodes).map(j => [j.node_id, j.market]), [['n1', ['M_SPY']]])
    assert.deepEqual(wokenFlags([{ node_id: 'n5', status: 'live', question: 'Blockade?', woken: [{ option: 'yes', on: '2026-11-25', evidence: 'carriers move' }], options: [{ key: 'yes', label: 'Yes', p: 0.05, effects: [] }] }], '2026-11-20').map(w => w.evidence), ['carriers move'])
    assert.deepEqual(belowFlags({ from_below: [{ basket: 'b1', signals: [{ signal: 'eps_miss', showing: ['A', 'B', 'C'], on_file: 20, share: 0.15 }] }] }, new Map([['b1', 'Regional Banks']]))[0].name, 'Regional Banks')
    assert.match(flagsPrompt(mv, '2026-11-27'), /1\. \[move\] target Homebuilding: win 20% → 20%, lose 20% → 40% \(no call\); moved by: "Q" → Hike up 20% \(hurts it\)/)
})

test('heatFlags: a theme heating up, its signals by name with the members showing them; in the writer\'s prompt', () => {
    const h = heatFlags({ heat: [{ code: 'T_q', name: 'Quantum computing', signals: [{ signal: '1.01', showing: ['IONQ', 'RGTI', 'QBTS'], on_file: 6, share: 0.5 }] }] }, (s) => (s === '1.01' ? 'material agreements' : s))
    assert.deepEqual(h, [{ kind: 'heat', code: 'T_q', name: 'Quantum computing', signals: [{ signal: 'material agreements', showing: 3, of: 6, share: 0.5, companies: ['IONQ', 'RGTI', 'QBTS'] }] }])
    assert.match(flagsPrompt(h, '2026-11-27'), /\[heat\] THEME Quantum computing heating up — .*material agreements at 3 of 6 members \(IONQ, RGTI, QBTS\)/)
})

test('weeklyFlags: compares with the week before, adds company moves from the parts, writes a line each, saves under the run', async () => {
    const saved = []
    const prev = { ...head, run: { run_id: 'run_0', as_of: '2026-11-20' }, industries: [{ code: 'HOME', name: 'Homebuilding', level: 'sub_industry', p_win: 0.4, p_lose: 0.0, paths: [] }] }
    setFlags({ read: async (id) => (id === 'run_1' ? head : prev), runs: async () => [{ run_id: 'run_1', as_of: '2026-11-27' }, { run_id: 'run_0', as_of: '2026-11-20' }],
        companyFlags: async () => ({ from_below: [{ basket: 'sub_industry:1', signals: [{ signal: '1.01', showing: ['A', 'B', 'C'], on_file: 9, share: 0.33 }] }] }),
        basketNames: async () => new Map([['sub_industry:1', 'Education Services']]), signalName: async () => (s) => (s === '1.01' ? '8-K 1.01 (material agreement)' : s),
        parts: async () => [{ key: 'co:X', scores: { rows: [{ symbol: 'X', code: 'C_X', p_win: 0.7, p_lose: 0 }] }, scores_prev: { rows: [{ symbol: 'X', code: 'C_X', p_win: 0.4, p_lose: 0 }] } }],
        payer: async () => null, system: () => 'F', call: async (a) => { written.push(a.user); return { data: { lines: [{ flag: 1, line: 'Homebuilding moves toward a loss.' }] } } },
        // What is building (building.js) rides the same doc, its own line kept — never sent to the line writer.
        building: async (ctx) => { asked.push(ctx); return { flags: [{ kind: 'building', target: 'trade', code: 'AVGO', direction: 'up', line: 'its target raised twice — AI orders' }], gaps: ['the setups could not be read'], cost_usd: 0.1 } },
        db: async () => ({ collection: () => ({ replaceOne: async (q, d) => saved.push(d) }) }) })
    const written = [], asked = []
    const r = await weeklyFlags('run_1')
    assert.equal(r.ok, true, r.reason)
    assert.deepEqual(r.flags.map(f => `${f.kind}:${f.target ?? f.name}:${f.code ?? f.signals[0].signal}`), ['move:target:HOME', 'below:Education Services:8-K 1.01 (material agreement)', 'move:company:C_X', 'building:trade:AVGO'])
    assert.equal(r.flags[0].line, 'Homebuilding moves toward a loss.')
    assert.equal(r.flags[3].line, 'its target raised twice — AI orders')
    assert.ok(!written[0].includes('AVGO'), 'the writer never sees the building flags')
    assert.deepEqual(asked, [{ asOf: '2026-11-27', run_id: 'run_1' }])
    assert.equal(r.cost_usd, 0.1)
    assert.match(r.gap, /the setups could not be read/)
    assert.deepEqual([saved[0]._id, saved[0].compared_with, saved[0].counts.move, saved[0].counts.below, saved[0].counts.building], ['run_1', 'run_0', 2, 1, 1])
})

test('moveBase: a company\'s big move is measured from the week\'s weekly score while the daily score moves on; last week\'s on the weekly day', () => {
    const W1 = { as_of: '2026-12-07', rows: [{ code: 'C_X' }] }, W0 = { as_of: '2026-11-30', rows: [{ code: 'C_X' }] }
    assert.equal(moveBase({ scores: { as_of: '2026-12-10', rows: [] }, scores_week: W1, scores_prev: W0 }), W1)
    assert.equal(moveBase({ scores: W1, scores_week: W1, scores_prev: W0 }), W0, 'the weekly run\'s day')
    assert.equal(moveBase({ scores: W1, scores_prev: W0 }), W0, 'a part from before the daily score')
    assert.equal(moveBase({ scores: W1 }), null)
})
