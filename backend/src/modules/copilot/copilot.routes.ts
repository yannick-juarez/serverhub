import { canSet, requireEnvironmentApp } from '../../middleware/environment';
import { Router, type RequestHandler } from 'express';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './copilot.controller';

/** Copilot: built into the shell (like Desktop), so never disabled by an environment's app list. */
const router = Router();

const manage: RequestHandler = (req, res, next) => {
  if (!canSet(req, 'sources')) {
    res.status(403).json({ success: false, error: 'You are not allowed to manage the sources of this environment.' });
    return;
  }
  next();
};

// Agents are managed in Sources by environment administrators; every member can use them.
router.get('/agents', asyncHandler(controller.listAgents));
router.post('/agents/test', manage, asyncHandler(controller.testAgent));
/** Claude Code CLI on this server: installed version and sign-in state (no account details). */
router.get('/claude-cli/status', manage, asyncHandler(controller.claudeCli));
router.post('/agents', manage, asyncHandler(controller.createAgent));
router.patch('/agents/:agentId', manage, asyncHandler(controller.updateAgent));
router.delete('/agents/:agentId', manage, asyncHandler(controller.deleteAgent));
router.post('/agents/:agentId/test', manage, asyncHandler(controller.testAgent));
router.get('/agents/:agentId/models', manage, asyncHandler(controller.agentModels));

router.use('/conversations', requireEnvironmentApp('copilot'));
router.get('/conversations', asyncHandler(controller.listConversations));
router.post('/conversations', asyncHandler(controller.createConversation));
router.get('/conversations/:id', asyncHandler(controller.getConversation));
router.patch('/conversations/:id', asyncHandler(controller.updateConversation));
router.delete('/conversations/:id', asyncHandler(controller.deleteConversation));
router.post('/conversations/:id/messages', asyncHandler(controller.sendMessage));

router.get('/usage', asyncHandler(controller.usage));

// Ollama administration (local or remote server of an agent, or a draft URL): environment administrators only.
router.get('/ollama/status', manage, asyncHandler(controller.ollamaStatus));
router.post('/ollama/updates', manage, asyncHandler(controller.ollamaUpdates));
router.post('/ollama/show', manage, asyncHandler(controller.ollamaShow));
router.post('/ollama/delete', manage, asyncHandler(controller.ollamaDelete));
router.post('/ollama/pull', manage, asyncHandler(controller.ollamaPull));
// Updates the system Ollama with the official install script: server administrators only (checked in the handler).
router.post('/ollama/upgrade', manage, asyncHandler(controller.ollamaUpgradeStart));
router.get('/ollama/upgrade', manage, asyncHandler(controller.ollamaUpgradeState));

export { router as copilotRouter };
