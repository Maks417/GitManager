import { execFileSync, spawn } from 'child_process'
import { existsSync } from 'fs'
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from 'http'
import { createServer as createHttpsServer } from 'https'
import type { AddressInfo } from 'net'
import { join } from 'path'
import { resolveGitBinary } from '../../src/git-worker/git-runner'

/** `git http-backend`, which some systems package apart from Git; null where it is missing. */
export function findHttpBackend(): string | null {
  const folder = execFileSync(resolveGitBinary(), ['--exec-path'], { encoding: 'utf8' }).trim()
  const program = join(folder, process.platform === 'win32' ? 'git-http-backend.exe' : 'git-http-backend')
  return existsSync(program) ? program : null
}

export interface GitHttpServer {
  /** `https://127.0.0.1:<port>` */
  origin: string
  /** `127.0.0.1:<port>` */
  host: string
  port: number
  /** User names and passwords received, as `user:password`, in order and without repeats in a row. */
  received: string[]
  /** The credentials that are accepted. */
  accept: Set<string>
  close: () => Promise<void>
}

export interface GitHttpServerOptions {
  /** Folder with the bare repositories to serve. */
  root: string
  accept?: string[]
  /** Makes it an HTTPS server. */
  tls?: { key: string; cert: string }
  /** Sends every request on to this address instead of serving it. */
  redirectTo?: string
  /** Answers accepted credentials with 403, like a token without the needed scope. */
  forbid?: string[]
}

/** Serves bare repositories on 127.0.0.1 like a Git host does: over smart HTTP, after Basic sign-in. */
export async function gitHttpServer(options: GitHttpServerOptions): Promise<GitHttpServer> {
  const backend = findHttpBackend()
  if (!backend) throw new Error('This Git has no http-backend')
  const accept = new Set(options.accept)
  const received: string[] = []

  const handle = (req: IncomingMessage, res: ServerResponse): void => {
    const basic = /^Basic (.+)$/i.exec(req.headers.authorization ?? '')?.[1]
    const credentials = basic ? Buffer.from(basic, 'base64').toString('utf8') : null
    if (credentials !== null && received.at(-1) !== credentials) received.push(credentials)
    if (options.redirectTo) {
      res.writeHead(302, { location: `${options.redirectTo}${req.url}` }).end()
      return
    }
    if (credentials === null || !accept.has(credentials)) {
      res.writeHead(401, { 'www-authenticate': 'Basic realm="Git"' }).end('Sign in\n')
      return
    }
    if (options.forbid?.includes(credentials)) {
      res.writeHead(403).end('Not allowed\n')
      return
    }
    serve(backend, options.root, credentials.split(':')[0]!, req, res)
  }

  const server = options.tls ? createHttpsServer(options.tls, handle) : createHttpServer(handle)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return {
    origin: `${options.tls ? 'https' : 'http'}://127.0.0.1:${port}`,
    host: `127.0.0.1:${port}`,
    port,
    received,
    accept,
    close: () =>
      new Promise((done) => {
        server.close(() => done())
        server.closeAllConnections()
      })
  }
}

/** Runs http-backend for one request, as a web server does (CGI). */
function serve(backend: string, root: string, user: string, req: IncomingMessage, res: ServerResponse): void {
  const [path = '', query = ''] = (req.url ?? '').split('?')
  const cgi = spawn(backend, [], {
    windowsHide: true,
    env: {
      ...process.env,
      GIT_PROJECT_ROOT: root,
      GIT_HTTP_EXPORT_ALL: '1',
      REMOTE_USER: user,
      REMOTE_ADDR: '127.0.0.1',
      REQUEST_METHOD: req.method,
      PATH_INFO: decodeURIComponent(path),
      QUERY_STRING: query,
      CONTENT_TYPE: req.headers['content-type'] ?? '',
      HTTP_CONTENT_ENCODING: req.headers['content-encoding'] ?? '',
      GIT_PROTOCOL: String(req.headers['git-protocol'] ?? '')
    }
  })
  cgi.stdin.on('error', () => undefined)
  req.pipe(cgi.stdin)
  let head: Buffer | null = Buffer.alloc(0)
  cgi.stdout.on('data', (chunk: Buffer) => {
    if (!head) {
      res.write(chunk)
      return
    }
    head = Buffer.concat([head, chunk])
    const end = head.indexOf('\r\n\r\n')
    if (end < 0) return
    let status = 200
    for (const line of head.subarray(0, end).toString('latin1').split('\r\n')) {
      const [name = '', value = ''] = line.split(/:\s*/, 2)
      if (name.toLowerCase() === 'status') status = Number.parseInt(value, 10)
      else res.setHeader(name, value)
    }
    res.writeHead(status)
    res.write(head.subarray(end + 4))
    head = null
  })
  cgi.on('close', () => {
    if (head) res.writeHead(500)
    res.end()
  })
}
