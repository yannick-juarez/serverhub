import type { NextFunction, Request, Response } from 'express';
import { allowsRequest, environmentIdOf, refuseApp } from '../../middleware/environment';
import { getGuestAccess } from '../environments/environments.service';
import { appLevel, appScope, isAppEnabled } from '../environments/permissions';
import { fileRoles, incomingShare, incomingShares, originOf, roleAllows, type FileOrigin, type FileRole } from '../shares/shares.service';
import { getGraph, graphScope, GraphError, listGraphs, type GraphScope, type GraphSummary } from './graphs.store';

declare global {
  namespace Express {
    interface Request {
      /** A graph of another environment, shown in the one of the request: `environment` is then the graph's own, seen as a guest. */
      guestGraph?: string;
    }
  }
}

/** The app that shows each kind of output: whoever may open it sees what graphs bring there, without access to Graph. */
const OUTPUT_APPS: Record<string, string> = {
  'output.contacts': 'contacts', 'output.events': 'calendar', 'output.files': 'folders', 'output.orders': 'orders', 'output.mail': 'mail',
  'output.tasks': 'tasks', 'output.orbits': 'globe', 'output.tracks': 'globe', 'output.trajectories': 'globe', 'output.locations': 'globe',
  'output.layers': 'globe',
};
const SOURCE_APPS: Record<string, string> = { contact: 'contacts', event: 'calendar', order: 'orders', mail: 'mail' };

function outputApp(req: Request, graphId: string, nodeId: string): string | undefined {
  const kind = getGraph(incomingShare('graph', graphId, environmentIdOf(req))?.environmentId ?? environmentIdOf(req), graphId).document.nodes.find((node) => node.id === nodeId)?.kind;
  return kind ? OUTPUT_APPS[kind] : undefined;
}

/** Graph itself needs the Graph app. What a graph shows in another app is read, and its records edited, with that app. */
export function graphGate(req: Request, res: Response, next: NextFunction): void {
  if (!req.environment || !isAppEnabled(req.environment, 'graph')) { refuseApp(req, res, 'graph'); return; }
  const source = /^\/([a-z]+)-sources\/?$/i.exec(req.path);
  if (source) {
    if (allowsRequest(req, 'graph', SOURCE_APPS[source[1].toLowerCase()] ?? 'globe')) next();
    else refuseApp(req, res, 'graph');
    return;
  }
  const output = /^\/([^/]+)\/outputs\/([^/]+)\/(?!apply\/?$)./i.exec(req.path);
  if (!output) {
    if (allowsRequest(req, 'graph')) next();
    else refuseApp(req, res, 'graph');
    return;
  }
  try {
    const app = outputApp(req, decodeURIComponent(output[1]), decodeURIComponent(output[2])) ?? 'graph';
    if (allowsRequest(req, app) || (req.method === 'GET' && allowsRequest(req, 'graph'))) next();
    else refuseApp(req, res, app);
  } catch (error) {
    next(error instanceof URIError ? new GraphError('Graph not found.', 404) : error);
  }
}

// ── Sharing ──────────────────────────────────────────────────────────────────

export const graphRoles = (req: Request) => fileRoles('graph', { environment: req.environment!, username: req.user?.username ?? '' });

/** The graphs shared with the reader. The others do not exist for them, nor does what they show in other apps. */
export function visibleGraphs(req: Request): (GraphSummary & { access: FileRole })[] {
  const roles = graphRoles(req);
  return listGraphs(environmentIdOf(req)).flatMap((graph) => {
    const access = roles.roleOf(graph.id, graph.created_by);
    return access ? [{ ...graph, access }] : [];
  });
}

/** Outputs that only show something. The others act (replies, orders): they stay in the environment of the graph. */
const OUTSIDE_OUTPUTS = ['contacts', 'events', 'locations', 'orbits', 'tracks', 'trajectories', 'layers'];

/** Graphs of other environments shown in this one, to look at. */
export function guestGraphs(req: Request): (GraphSummary & { access: FileRole; environmentId: string; from: FileOrigin })[] {
  const username = req.user?.username ?? '';
  const shares = incomingShares('graph', environmentIdOf(req));
  const lists = new Map([...new Set(shares.map((share) => share.environmentId))].map((id) => [id, new Map(listGraphs(id).map((graph) => [graph.id, graph]))]));
  return shares.flatMap(({ fileId, environmentId }) => {
    const graph = lists.get(environmentId)?.get(fileId);
    return graph ? [{ ...graph, access: 'viewer' as const, environmentId, from: originOf({ kind: 'graph', id: fileId, environmentId, owner: graph.created_by }, username) }] : [];
  });
}

/** The graphs that bring one kind of output to the other apps, with the environment each one is in. */
export function graphsShowing(req: Request, output: string): (GraphSummary & { environmentId: string; guest: boolean })[] {
  return [
    ...visibleGraphs(req).map((graph) => ({ ...graph, environmentId: environmentIdOf(req), guest: false })),
    ...(OUTSIDE_OUTPUTS.includes(output) ? guestGraphs(req).map((graph) => ({ ...graph, guest: true })) : []),
  ].filter((graph) => graph.outputs.includes(output));
}

/** When the graph was shared from another environment, the request goes on there, with nothing but this graph open to it. */
export function enterAsGuest(req: Request, graphId: string): boolean {
  if (req.guestGraph) return req.guestGraph === graphId;
  const share = incomingShare('graph', graphId, environmentIdOf(req));
  if (!share) return false;
  req.environment = getGuestAccess(share.environmentId);
  req.guestGraph = graphId;
  return true;
}

export function requireGraphRole(req: Request, graphId: string, needed: FileRole): FileRole {
  const role = graphRoles(req).roleOf(graphId, getGraph(environmentIdOf(req), graphId).created_by);
  if (!role) throw new GraphError('Graph not found.', 404);
  if (!roleAllows(role, needed)) throw new GraphError(needed === 'owner' ? 'Only the owner of this graph can do this.' : 'This graph was shared with you to look at only.', 403);
  return role;
}

/** Records of an output its author left editable are edited with the app that shows them, whoever may change the graph itself. */
const VIEWER_CHANGES = /^\/[^/]+\/outputs\/[^/]+\/(match|records\/.+|overrides)\/?$/i;

/** Every route under /:id: reading needs the graph to be shared, changing or running it for real an editor, deleting it its owner. */
export function graphParam(req: Request, _res: Response, next: NextFunction, graphId: string): void {
  const needed: FileRole = req.method === 'GET' || req.method === 'HEAD' || VIEWER_CHANGES.test(req.path) ? 'viewer'
    : req.method === 'DELETE' ? 'owner' : 'editor';
  try {
    if (enterAsGuest(req, graphId)) {
      if (req.method !== 'GET' && req.method !== 'HEAD' && !/\/match\/?$/i.test(req.path)) throw new GraphError('This graph belongs to another environment: it can only be viewed here.', 403);
    } else requireGraphRole(req, graphId, needed);
    next();
  } catch (error) { next(error); }
}

/** The apps a run may read and write: those of the person who asks for it. */
export const requestScope = (req: Request): GraphScope =>
  // A guest runs the graph as saved: it reads what its author could, and changes nothing.
  req.guestGraph ? { apps: graphScope(environmentIdOf(req), req.guestGraph).apps, writableApps: [] } : appScope(req.environment!);

/** An output shown in its app is what the author of the graph made of it, whatever else the reader can open. */
export function outputScope(req: Request): GraphScope {
  if (req.guestGraph) return requestScope(req);
  const app = outputApp(req, req.params.id, req.params.nodeId);
  return app && appLevel(req.environment!, app) !== 'none' ? graphScope(environmentIdOf(req), req.params.id) : requestScope(req);
}
