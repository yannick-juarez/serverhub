import express, { Router, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { resolveSession } from '../modules/auth/auth.service';

/** Pages open to everyone. Vite builds them from index.html, apart from the platform (app.html). */
const PUBLIC_PAGES = new Set(['/landing', '/login', '/signup', '/forgot-password']);
/** Links sent by email, and the page that signs the desktop app in. An invitation opens with or without an account: signed in, the platform shows it. */
const INVITATION_PAGE = /^\/invite\/[\w-]+$/;
const ACCOUNT_LINK = /^\/(reset|verify|open-app)\/[\w-]+$/;
const PUBLIC_ENTRY = 'index.html';
const PLATFORM_ENTRY = 'app.html';

type ManifestChunk = { file: string; css?: string[]; assets?: string[]; imports?: string[]; dynamicImports?: string[] };

/** URLs of the files the public pages load: everything reachable from their entry in Vite's manifest. */
export function publicFilesOf(manifest: Record<string, ManifestChunk>): Set<string> {
  const files = new Set<string>();
  const seen = new Set<string>();
  const queue = [PUBLIC_ENTRY];
  for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
    const chunk = manifest[key];
    if (!chunk || seen.has(key)) continue;
    seen.add(key);
    for (const file of [chunk.file, ...(chunk.css ?? []), ...(chunk.assets ?? [])]) files.add(`/${file}`);
    queue.push(...(chunk.imports ?? []), ...(chunk.dynamicImports ?? []));
  }
  return files;
}

/** The session cookie. Only used to read pages and files, never to act: the API wants the Authorization header. */
function sessionToken(req: Request): string | undefined {
  const value = /(?:^|;\s*)token=([^;]*)/.exec(req.headers.cookie ?? '')?.[1];
  try {
    return value && decodeURIComponent(value);
  } catch {
    return undefined;
  }
}

/**
 * Serves the built frontend. Without a session only the public pages and the files they load exist: any other page
 * leads to the login, and any other file (application code, dossiers, samples, Cesium) answers 404 whether it exists or not.
 */
export function serveFrontend(dist: string): Router {
  const router = Router();
  const manifestPath = path.join(dist, '.vite', 'manifest.json');
  const hashedAssets = path.join(dist, 'assets') + path.sep;

  let publicFiles = new Set<string>();
  let manifestTime = 0;
  // Read again after a build, which replaces the files before this server restarts. Unreadable: nothing is public.
  const isPublicFile = (url: string): boolean => {
    try {
      const { mtimeMs } = fs.statSync(manifestPath);
      if (mtimeMs !== manifestTime) {
        publicFiles = publicFilesOf(JSON.parse(fs.readFileSync(manifestPath, 'utf8')));
        manifestTime = mtimeMs;
      }
    } catch (error) {
      console.error('[ServerHub] Frontend manifest unreadable, rebuild the frontend:', error);
      publicFiles = new Set();
      manifestTime = 0;
    }
    return publicFiles.has(url);
  };

  // Built files carry a content hash in their name: a new version is a new URL, so browsers never have to ask again.
  const files = (visibility: 'public' | 'private') => express.static(dist, {
    index: false,
    redirect: false,
    setHeaders: (res, filePath) => {
      res.setHeader('Cache-Control', filePath.startsWith(hashedAssets)
        ? `${visibility}, max-age=31536000, immutable`
        : `${visibility}, no-cache`);
    },
  });
  const publicStatic = files('public');
  const privateStatic = files('private');

  // The same URL answers differently with and without a session: nothing may keep a copy.
  const page = (res: Response, entry: string) => {
    res.sendFile(path.join(dist, entry), { cacheControl: false, headers: { 'Cache-Control': 'private, no-store' } });
  };
  const redirect = (res: Response, target: string) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.redirect(302, target);
  };

  router.use((req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || /^\/api(\/|$)/i.test(req.path)) { next(); return; }

    if (PUBLIC_PAGES.has(req.path) || ACCOUNT_LINK.test(req.path)) { page(res, PUBLIC_ENTRY); return; }
    if (req.path.startsWith('/assets/') && isPublicFile(req.path)) { publicStatic(req, res, next); return; }

    if (resolveSession(sessionToken(req))) {
      // SPA fallback: what is not a file is a page of the platform.
      privateStatic(req, res, (error?: unknown) => { if (error) next(error); else page(res, PLATFORM_ENTRY); });
      return;
    }

    if (INVITATION_PAGE.test(req.path)) {
      page(res, PUBLIC_ENTRY);
    } else if (req.path === '/') {
      // The query is kept: Shopify opens this address with signed parameters after an install.
      const query = req.originalUrl.indexOf('?');
      redirect(res, `/landing${query < 0 ? '' : req.originalUrl.slice(query)}`);
    } else if (req.headers.accept?.includes('text/html')) {
      redirect(res, '/login');
    } else {
      res.status(404).setHeader('Cache-Control', 'private, no-store').type('text').send('Not found');
    }
  });
  return router;
}
