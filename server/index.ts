// The /api server: plain node:http, one route, POST /api/replies/sort. Everything else is 404.

import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { performance } from 'node:perf_hooks'
import { createBedrockModel } from './bedrock'
import { createAdminClient, createUserClientFactory } from './clients'
import { ConfigError, readConfig } from './config'
import { createFakeModel } from './fakeModel'
import { sortReply, type SortDeps } from './sortReply'

const ROUTE = '/api/replies/sort'
const MAX_BODY_BYTES = 4096

function send(res: ServerResponse, http: number, body: Record<string, unknown>) {
  const text = JSON.stringify(body)
  res.writeHead(http, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  })
  res.end(text)
}

/** Reads the body up to a small limit. Resolves null when it is too large or not JSON. */
function readJson(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        resolve(null)
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        resolve(null)
      }
    })
    req.on('error', () => resolve(null))
  })
}

function main() {
  let config
  try {
    config = readConfig(process.env)
  } catch (e) {
    // Config messages are written for people and hold no secret.
    console.error(e instanceof ConfigError ? e.message : 'The server could not start.')
    process.exit(1)
  }

  const deps: SortDeps = {
    userClient: createUserClientFactory(config.backendUrl, config.publishableKey),
    adminClient: createAdminClient(config.backendUrl),
    model: config.useFakeModel ? createFakeModel() : createBedrockModel(config.bedrockRegion),
    now: () => performance.now(),
    modelId: config.modelId,
    capOverride: config.capOverride,
    log: (line) => console.log(line),
  }

  const server = createServer(async (req, res) => {
    const path = (req.url ?? '').split('?')[0]
    if (req.method !== 'POST' || path !== ROUTE) {
      send(res, 404, { code: 'not_found' })
      return
    }
    const body = await readJson(req)
    const out = await sortReply(deps, { authorization: req.headers.authorization, body })
    send(res, out.http, out.body)
  })

  server.listen(config.port, config.host, () => {
    console.log(JSON.stringify({ event: 'api_listening', port: config.port, fake_model: config.useFakeModel }))
  })
}

main()
