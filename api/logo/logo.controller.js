// /api/logo/:symbol — a company's logo (services/logo.service.js; forecast-view.md §8e). The image with a 30-day browser
// cache, or 404 (none, or not reachable now) cached an hour, so the page shows the ticker's letter and asks again later.
import { makeHandle } from '../_shared/handle.util.js'
import { httpError } from '../../services/httpError.util.js'
import { getLogo, cleanSymbol } from '../../services/logo.service.js'

const handle = makeHandle('[logo:controller]')
const MONTH_S = 30 * 24 * 60 * 60

export const getCompanyLogo = handle('getCompanyLogo', async (req, res) => {
    if (!cleanSymbol(req.params.symbol)) throw httpError(400, 'a ticker symbol is required')
    const logo = await getLogo(req.params.symbol)
    if (!logo) {
        res.set('Cache-Control', 'private, max-age=3600')
        return res.status(404).send({ error: 'no logo' })
    }
    res.set('Cache-Control', `private, max-age=${MONTH_S}, immutable`)
    res.type(logo.type).send(logo.buf)
})
