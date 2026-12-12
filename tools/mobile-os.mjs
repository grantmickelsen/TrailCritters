import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { preview } from 'vite'

const platform = process.argv[2]
if (!['android', 'ios'].includes(platform)) throw Error('Expected android or ios')
mkdirSync('.work', { recursive: true })
const resultFile = '.work/' + platform + '-browser-result.json'
rmSync(resultFile, { force: true })
const server = await preview({
  preview: { host: '127.0.0.1', port: Number(process.env.MOBILE_TEST_PORT || 4173), strictPort: true },
  plugins: [{
    name: 'mobile-os-test',
    configurePreviewServer(server) {
      server.middlewares.use('/__mobile_test', (_req, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end(readFileSync('tools/mobile-os.html'))
      })
      server.middlewares.use('/__mobile_result', async (req, res) => {
        let body = ''
        for await (const chunk of req) body += chunk
        const result = JSON.parse(body)
        const expected = platform === 'android' ? /Android.*Chrome\// : /iPhone.*Safari\//
        result.passed = Boolean(result.passed && expected.test(result.browser))
        writeFileSync(resultFile, JSON.stringify(result))
        res.end('Received')
      })
    },
  }],
})
process.on('SIGTERM', () => server.httpServer.close())
