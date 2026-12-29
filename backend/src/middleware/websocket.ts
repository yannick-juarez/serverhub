import WebSocket from 'ws';
import http from 'http';
import url from 'url';
import { findActiveAccount, resolveSession } from '../modules/auth/auth.service';
import { EnvironmentError, getEnvironmentAccess } from '../modules/environments/environments.service';
import { appLevel } from '../modules/environments/permissions';

export type WsMessage = {
  type: 'message' | 'notification' | 'typing' | 'status';
  payload: Record<string, unknown>;
};

const wsClients = new Map<string, Map<WebSocket, { username: string; is_admin: boolean }>>();

export const setupWebSocketServer = (server: http.Server) => {
  const wss = new WebSocket.Server({ noServer: true });

  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    const queryUrl = new URL(req.url ?? '', `http://${req.headers.host}`);
    const workspaceId = queryUrl.searchParams.get('workspace');

    if (!workspaceId) {
      ws.close(1008, 'Missing workspace parameter');
      return;
    }

    // Only authenticated members of the environment with Messages enabled may listen to its events.
    let username: string;
    let isAdmin: boolean;
    try {
      const session = resolveSession(queryUrl.searchParams.get('token') ?? undefined);
      if (!session) throw new Error('unauthorized');
      username = session.username.trim().toLowerCase();
      isAdmin = session.is_admin;
      const access = getEnvironmentAccess(session, workspaceId);
      if (appLevel(access, 'messages') === 'none') throw new Error('disabled');
    } catch {
      ws.close(1008, 'Unauthorized');
      return;
    }

    // Add client to workspace group
    if (!wsClients.has(workspaceId)) {
      wsClients.set(workspaceId, new Map());
    }
    wsClients.get(workspaceId)?.set(ws, { username, is_admin: isAdmin });

    console.log(`[WebSocket] Client connected to workspace '${workspaceId}'`);

    ws.on('message', (data: WebSocket.RawData) => {
      try {
        const message = JSON.parse(data.toString()) as WsMessage;
        // Handle incoming messages from client if needed
        console.log(`[WebSocket] Message received:`, message.type);
      } catch (error) {
        console.error('[WebSocket] Error parsing message:', error);
      }
    });

    ws.on('close', () => {
      wsClients.get(workspaceId)?.delete(ws);
      if (wsClients.get(workspaceId)?.size === 0) {
        wsClients.delete(workspaceId);
      }
      console.log(`[WebSocket] Client disconnected from workspace '${workspaceId}'`);
    });

    ws.on('error', (error) => {
      console.error('[WebSocket] Connection error:', error);
    });
  });

  // Handle upgrade requests
  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url ?? '', `http://${request.headers.host}`).pathname;

    if (pathname === '/api/messages/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  return { wss, broadcastMessage };
};

export const broadcastMessage = (
  workspaceId: string,
  message: WsMessage,
  recipients?: string[],
) => {
  const clients = wsClients.get(workspaceId);
  if (!clients) return;

  const data = JSON.stringify(message);
  const allowed = recipients?.map((username) => username.trim().toLowerCase());
  clients.forEach((actor, client) => {
    if ((!allowed || allowed.includes(actor.username)) && client.readyState === WebSocket.OPEN) {
      try {
        const account = findActiveAccount(actor.username);
        if (!account) {
          client.close(1008, 'Unauthorized');
          return;
        }
        const access = getEnvironmentAccess(account, workspaceId);
        if (appLevel(access, 'messages') === 'none') {
          client.close(1008, 'Unauthorized');
          return;
        }
      } catch (error) {
        if (!(error instanceof EnvironmentError)) console.error('[WebSocket] Environment access check failed:', error);
        client.close(1008, 'Unauthorized');
        return;
      }
      client.send(data, (error) => {
        if (error) {
          console.error('[WebSocket] Error sending message:', error);
        }
      });
    }
  });
};

export const broadcastNewMessage = (
  workspaceId: string,
  message: {
    message_id: string;
    conversation_type: 'channel' | 'direct' | 'group';
    conversation_id: string;
    author_user_id: string;
    author_username: string;
    content: string;
    attachments: { attachment_id: string; name: string; content_type: string; size: number }[];
    created_at: string;
    updated_at: string;
  },
  recipients?: string[],
) => {
  broadcastMessage(workspaceId, {
    type: 'message',
    payload: message,
  }, recipients);
};
