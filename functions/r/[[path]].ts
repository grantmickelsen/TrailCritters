// Serves byte ranges of trail tile archives and species posting packs, which
// Cloudflare Pages' static hosting would otherwise send whole. See src/byte-range.ts.
import { serveRange } from '../../src/byte-range'

type Context = {
  request: Request
  env: { ASSETS: { fetch: (request: Request) => Promise<Response> } }
}

export const onRequestGet = ({ request, env }: Context) =>
  serveRange(request, (url) => env.ASSETS.fetch(new Request(url)))
