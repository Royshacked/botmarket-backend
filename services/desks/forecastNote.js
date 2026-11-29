// The Forecast mode's note to Axl (forecast-questions.md; Roy, 2026-11-29) — its own module: axl.desk reads it, and the
// tests import it without the desks' index (an import cycle through axl.desk).

/**
 * The app's note on a question asked in the Forecast mode that was NOT built (Roy, 2026-11-29: "no indication in ui that
 * something happens"): what the check found, so Axl says in one line why nothing was built — and that the week's question
 * is kept — before he answers. Null for any other turn. Pure.
 */
export function forecastNote(f) {
    if (!f?.verdict) return null
    const why = {
        same: 'the house already tracks this exact question',
        close: `the house tracks a near question${f.near ? ` ("${f.near}")` : ''}, and the user chose to see it rather than build theirs — they can pick Forecast again and choose "Build mine anyway"`,
        company: `the house already reads ${f.company ?? 'that company'} on its own`,
        not_a_question: `it asks for a view or advice, nothing the forecast can decide by a date${f.reason ? ` (${f.reason})` : ''} — say how it could be asked as an event (one example)`,
        refused: `the forecast does not take it as a question${f.reason ? ` (${f.reason})` : ''}`,
        failed: 'the check against the forecast could not run just now — they can try again',
    }[f.verdict] ?? `the check said: ${f.reason ?? f.verdict}`
    return `[App note, not the user's words: the user asked this in the FORECAST MODE, to build it into the house's forecast. It was NOT built: ${why}. Nothing was built and their weekly question is kept. Say that in ONE short line first, then answer the question (ask_forecast).]`
}
