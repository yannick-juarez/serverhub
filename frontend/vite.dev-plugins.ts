import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import compression from 'compression'
import { parseAst, type Connect, type Plugin } from 'vite'

const require = createRequire(import.meta.url)
const packs = new Map<string, Map<string, string>>()

/** Icon name → its `GenIcon` data, read from the pack's generated source. */
function readPack(name: string): Map<string, string> {
  let icons = packs.get(name)
  if (!icons) {
    icons = new Map()
    const source = readFileSync(require.resolve(`react-icons/${name}`).replace(/index\.js$/, 'index.mjs'), 'utf8')
    for (const [, icon, data] of source.matchAll(/export function (\w+) ?\(props\) \{\s*return GenIcon\((.*)\)\(props\);/g)) {
      icons.set(icon, data)
    }
    packs.set(name, icons)
  }
  return icons
}

/**
 * The dev server has no tree shaking: importing one icon downloads its whole pack, ~24 MB for the packs used here.
 * Each named import from a pack is replaced by the few icons it asks for. Builds are already tree-shaken.
 */
export function inlineIcons(): Plugin {
  return {
    name: 'inline-react-icons',
    apply: 'serve',
    transform(code, id) {
      if (id.includes('/node_modules/') || !/\.[jt]sx?(\?|$)/.test(id) || !code.includes('react-icons/')) return
      let result = code
      let changed = false
      // From the end, so the positions of the earlier statements stay valid.
      for (const node of parseAst(code).body.reverse()) {
        if (node.type !== 'ImportDeclaration') continue
        const pack = /^react-icons\/([a-z0-9]+)$/.exec(String(node.source.value))?.[1]
        if (!pack || pack === 'lib') continue
        const icons = readPack(pack)
        const definitions = node.specifiers.map((specifier) => {
          if (specifier.type !== 'ImportSpecifier' || specifier.imported.type !== 'Identifier') return null
          const data = icons.get(specifier.imported.name)
          return data && `function ${specifier.local.name}(props) { return __GenIcon(${data})(props); }`
        })
        // An unknown icon keeps its import, so the browser reports the usual error.
        if (definitions.some((definition) => !definition)) continue
        const { start, end } = node as unknown as { start: number; end: number }
        // Same number of lines, so source maps stay right.
        const lines = '\n'.repeat(code.slice(start, end).split('\n').length - 1)
        result = result.slice(0, start) + definitions.join(' ') + lines + result.slice(end)
        changed = true
      }
      if (!changed) return
      return { code: `import { GenIcon as __GenIcon } from "react-icons/lib"; ${result}`, map: null }
    },
  }
}

/** Vite's dev server sends everything uncompressed, which is slow through an SSH tunnel or a remote connection. */
export function compressDevServer(): Plugin {
  return {
    name: 'compress-dev-server',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(
        compression({
          level: 4,
          // From the API, JSON only: event streams must not be held back, and media is compressed already.
          filter: (req, res) => req.url?.startsWith('/api')
            ? String(res.getHeader('Content-Type')).startsWith('application/json')
            : compression.filter(req, res),
        }) as unknown as Connect.NextHandleFunction,
      )
    },
  }
}

/** Picks the page to serve like the backend does in production (backend/src/middleware/frontend.ts). Not a protection. */
export function publicAndPlatformPages(): Plugin {
  return {
    name: 'public-and-platform-pages',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const [pathname, query] = (req.url ?? '/').split('?')
        const isPage = req.headers.accept?.includes('text/html')
          && !/^\/(api|samples|dossiers|cesium|src|node_modules|@[^/]*)(\/|$)/.test(pathname)
        if (!isPage) return next()
        const suffix = query ? `?${query}` : ''
        if (/^\/(login|landing|signup|forgot-password)$|^\/(reset|verify|open-app)\/[\w-]+$/.test(pathname)) {
          req.url = `/index.html${suffix}`
        } else if (/(?:^|;\s*)token=[^;]/.test(req.headers.cookie ?? '')) {
          req.url = `/app.html${suffix}`
        } else if (pathname.startsWith('/invite/')) {
          req.url = `/index.html${suffix}`
        } else {
          res.writeHead(302, { Location: pathname === '/' ? `/landing${suffix}` : '/login', 'Cache-Control': 'no-store' })
          res.end()
          return
        }
        next()
      })
    },
  }
}
