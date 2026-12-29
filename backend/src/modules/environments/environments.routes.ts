import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as controller from './environments.controller';
import * as invitations from './invitations.routes';

const router = Router();
router.use(requireAuth);
router.get('/', asyncHandler(controller.list));
router.post('/', asyncHandler(controller.create));
router.get('/:environmentId', asyncHandler(controller.get));
router.patch('/:environmentId', asyncHandler(controller.update));
router.delete('/:environmentId', asyncHandler(controller.remove));
router.get('/:environmentId/members', asyncHandler(controller.listMembers));
router.get('/:environmentId/invitable-users', asyncHandler(controller.listInvitableUsers));
router.post('/:environmentId/members', asyncHandler(controller.addMember));
router.patch('/:environmentId/members/:userId', asyncHandler(controller.updateMember));
router.delete('/:environmentId/members/:userId', asyncHandler(controller.removeMember));
router.get('/:environmentId/groups', asyncHandler(controller.listGroups));
router.post('/:environmentId/groups', asyncHandler(controller.createGroup));
router.patch('/:environmentId/groups/:groupId', asyncHandler(controller.updateGroup));
router.delete('/:environmentId/groups/:groupId', asyncHandler(controller.deleteGroup));
router.get('/:environmentId/invitations', asyncHandler(invitations.list));
router.post('/:environmentId/invitations', asyncHandler(invitations.create));
router.post('/:environmentId/invitations/:invitationId/renew', asyncHandler(invitations.renew));
router.delete('/:environmentId/invitations/:invitationId', asyncHandler(invitations.revoke));
export { router as environmentsRouter };

/** /api/public-environments: apart from /environments, where any path segment can be the id of an environment. */
const publicEnvironments = Router();
publicEnvironments.use(requireAuth);
publicEnvironments.get('/', asyncHandler(controller.listPublic));
publicEnvironments.post('/:environmentId/join', asyncHandler(controller.joinPublic));
export { publicEnvironments as publicEnvironmentsRouter };

const icons = Router();
icons.get('/:id', controller.icon);
export { icons as environmentIconsRouter };
