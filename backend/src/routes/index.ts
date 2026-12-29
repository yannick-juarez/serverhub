import { Router, type RequestHandler } from 'express';
import { authRouter } from '../modules/auth/auth.routes';
import { accountRouter, avatarsRouter } from '../modules/accounts/accounts.routes';
import { monitoringRouter } from '../modules/monitoring/monitoring.routes';
import { databaseRouter } from '../modules/database/database.routes';
import { filesRouter } from '../modules/files/files.routes';
import { assetFilesRouter, assetsRouter } from '../modules/assets/assets.routes';
import { servicesRouter } from '../modules/services/services.routes';
import { logsRouter } from '../modules/logs/logs.routes';
import { cronRouter } from '../modules/cron/cron.routes';
import { connectionsRouter } from '../modules/connections/connections.routes';
import { shopifyOAuthRouter } from '../modules/connections/shopify.routes';
import { requestsRouter } from '../modules/requests/requests.routes';
import { preferencesRouter } from '../modules/preferences/preferences.routes';
import { usersRouter } from '../modules/users/users.routes';
import { messagesRouter } from '../modules/messages/messages.routes';
import { calendarRouter } from '../modules/calendar/calendar.routes';
import { tasksRouter } from '../modules/tasks/tasks.routes';
import { updatesRouter } from '../modules/updates/updates.routes';
import { inventaryRouter } from '../modules/inventary/inventary.routes';
import { ordersRouter } from '../modules/orders/orders.routes';
import { mailRouter } from '../modules/mail/mail.routes';
import { desktopRouter } from '../modules/desktop/desktop.routes';
import { contactsRouter } from '../modules/contacts/contacts.routes';
import { notesRouter } from '../modules/notes/notes.routes';
import { historyRouter } from '../modules/history/history.routes';
import { sharesRouter } from '../modules/shares/shares.routes';
import { publicationsRouter } from '../modules/publications/publications.routes';
import { environmentIconsRouter, environmentsRouter, publicEnvironmentsRouter } from '../modules/environments/environments.routes';
import { asyncHandler } from '../middleware/asyncHandler';
import { emailLogo } from '../modules/mail/mail.templates';
import { invitationsRouter } from '../modules/environments/invitations.routes';
import { situationsRouter } from '../modules/situations/situations.routes';
import { feedsRouter } from '../modules/feeds/feeds.routes';
import { globeRouter } from '../modules/globe/globe.routes';
import { interfacesRouter } from '../modules/interfaces/interfaces.routes';
import { graphsRouter } from '../modules/graphs/graphs.routes';
import { graphGate } from '../modules/graphs/graphs.access';
import { graphPhotosRouter } from '../modules/graphs/graphs.photos';
import { copilotRouter } from '../modules/copilot/copilot.routes';
import {
  mediaFilesTicketRouter, mediaStorageTicketRouter, mediaStreamRouter, mediaFilesEditRouter, mediaStorageEditRouter,
} from '../modules/media/media.routes';
import { leadsRouter } from '../modules/leads/leads.routes';
import { requireAdmin, requireAuth } from '../middleware/auth';
import { allowsRequest, canSet, refuseApp, requireEnvironment, requireEnvironmentApp } from '../middleware/environment';

const router = Router();

/**
 * Everything else under /api needs a session, including routes added later without their own guard. These carry
 * their own credential instead: the login and sign-up themselves, the secret link of an invitation, the photos of people, Shopify's signed redirects, and signed links loaded by <img> or <video>.
 */
const PUBLIC_ROUTES = [/^\/email-logo\.png$/, /^\/auth\/(login|options|signup|passkey|passkey\/options|app|password\/forgot|password\/reset|email\/verify)$/, /^\/(avatars|environment-icons)\/[\w-]{22}$/, /^\/invitations\/[\w-]{43}$/, /^\/shopify-oauth\//, /^\/media\/stream$/, /^\/graph-photos\//, /^\/assets\/f\//];
router.use((req, res, next) => {
  // Visitors of the landing page have no session: they can send a request (rate limited), never read one.
  const sendsLead = req.method === 'POST' && /^\/leads\/?$/.test(req.path);
  if (sendsLead || PUBLIC_ROUTES.some((route) => route.test(req.path))) next();
  else requireAuth(req, res, next);
});

/** Resolves the active environment (X-Environment-Id) and rejects apps disabled in it. */
const app = (appId: string) => [requireAuth, requireEnvironment, requireEnvironmentApp(appId)];

/** Table files belong to Table. Graphs read them, and Sources manages them too. */
const interfacesGate: RequestHandler[] = [requireAuth, requireEnvironment, (req, res, next) => {
  if (allowsRequest(req, 'table') || canSet(req, 'sources') || (req.method === 'GET' && allowsRequest(req, 'graph'))) next();
  else refuseApp(req, res, 'table');
}];

router.use('/auth', authRouter);
// One's own account (profile, password, passkeys), the people one works with, and how accounts are opened.
router.use('/account', accountRouter);
router.use('/avatars', avatarsRouter);
router.use('/environment-icons', environmentIconsRouter);
router.use('/monitoring', app('monitoring'), monitoringRouter);
router.use('/db', app('table'), databaseRouter);
router.use('/files', app('folders'), filesRouter);
router.use('/services', app('monitoring'), servicesRouter);
router.use('/logs', app('monitoring'), logsRouter);
// Scheduled tasks are a Monitoring section (the former Tasks app); they run shell commands, so admins only.
router.use('/cron', app('monitoring'), requireAdmin, cronRouter);
router.use('/connections', connectionsRouter);
// Shopify's OAuth redirect: authenticated by its single-use state and HMAC, not by a session.
router.use('/shopify-oauth', shopifyOAuthRouter);
router.use('/requests', app('table'), requestsRouter);
router.use('/preferences', preferencesRouter);
router.use('/users', usersRouter);
router.use('/messages', messagesRouter);
router.use('/calendar', app('calendar'), calendarRouter);
// Tasks: boards of cards. Planning reads the same tasks to generate a schedule.
router.use('/tasks', app('tasks'), tasksRouter);
// Requests sent from the public landing page (demo, account, application), read by admins in Settings.
router.use('/leads', leadsRouter);
router.use('/updates', updatesRouter);
router.use('/inventary', app('inventary'), inventaryRouter);
// Orders: e-commerce orders entered by hand or synced by graphs (PrestaShop, Shopify, any table bound to the order schema).
router.use('/orders', app('orders'), ordersRouter);
// Mail: IMAP / SMTP accounts of Sources read and written from the Mail app, plus the state of graph mailboxes.
router.use('/mail', app('mail'), mailRouter);
// Desktops: per-user boards of shortcuts (links, apps, files, folders). Built into the shell, so never disabled.
router.use('/desktop', requireAuth, requireEnvironment, desktopRouter);
router.use('/contacts', app('contacts'), contactsRouter);
router.use('/notes', app('notes'), notesRouter);
router.use('/situations', app('situations'), situationsRouter);
router.use('/feeds', app('feeds'), feedsRouter);
router.use('/globe', app('globe'), globeRouter);
router.use('/interfaces', interfacesGate, interfacesRouter);
// AI Copilot: agents (managed in Sources), personal conversations and token usage. Built into the shell, never disabled.
router.use('/copilot', requireAuth, requireEnvironment, copilotRouter);
// Data pipelines (Blueprint-style node graphs) over Sources, pushing results into Contacts, Calendar and Files.
router.use('/graphs', requireAuth, requireEnvironment, graphGate, graphsRouter);
// Who may open a graph or a document: each request is checked against the app of the file.
router.use('/history', requireAuth, requireEnvironment, historyRouter);
router.use('/shares', requireAuth, requireEnvironment, sharesRouter);
// What users published for everyone on the platform: each kind of file is checked against its app.
router.use('/publications', requireAuth, requireEnvironment, publicationsRouter);
router.use('/environments', environmentsRouter);
router.use('/public-environments', publicEnvironmentsRouter);
// Links sent by email to join an environment: readable without a session, by whoever holds the link.
router.use('/invitations', invitationsRouter);
/** In every email Polarstar sends, loaded by mail apps. */
router.get('/email-logo.png', asyncHandler(async (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.type('png').send(await emailLogo());
}));
router.use('/media/ticket/files', app('folders'), mediaFilesTicketRouter);
router.use('/media/ticket/storage', app('monitoring'), mediaStorageTicketRouter);
router.use('/media/edit/files', app('folders'), mediaFilesEditRouter);
router.use('/media/edit/storage', app('monitoring'), mediaStorageEditRouter);
router.use('/media/stream', mediaStreamRouter);
// Contact photos bound by graphs: signed capability links, loaded by <img> without a session header.
router.use('/graph-photos', graphPhotosRouter);
// Assets (the Assets space of Files): signed links loaded without a session header, and the list for any signed-in app.
router.use('/assets/f', assetFilesRouter);
router.use('/assets', requireAuth, requireEnvironment, assetsRouter);

export { router };
