import { Router } from 'express';
import {
  handleCreateCalendar,
  handleDeleteCalendar,
  handleListCalendars,
  handleUpdateCalendar,
  handleCreateEvent,
  handleDeleteEvent,
  handleListEvents,
  handleUpdateEvent,
  handleGetGhostPlacements,
  handlePreviewPlan,
  handleApplyPlan,
  handleListMasks,
  handleCreateMask,
  handleUpdateMask,
  handleDeleteMask,
  handleGeocode,
  handleListTags,
  handleCreateTag,
  handleUpdateTag,
  handleDeleteTag,
} from './calendar.controller';
import { taskRecordsRouter } from '../tasks/tasks.routes';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';

const router = Router();

router.use(requireAuth);

router.get('/tags', asyncHandler(handleListTags));
router.post('/tags', asyncHandler(handleCreateTag));
router.patch('/tags/:tagId', asyncHandler(handleUpdateTag));
router.delete('/tags/:tagId', asyncHandler(handleDeleteTag));

// Calendars
router.get('/calendars', asyncHandler(handleListCalendars));
router.post('/calendars', asyncHandler(handleCreateCalendar));
router.patch('/calendars/:calendarId', asyncHandler(handleUpdateCalendar));
router.delete('/calendars/:calendarId', asyncHandler(handleDeleteCalendar));

// Events
router.get('/events', asyncHandler(handleListEvents));
router.post('/events', asyncHandler(handleCreateEvent));
router.patch('/events/:eventId', asyncHandler(handleUpdateEvent));
router.delete('/events/:eventId', asyncHandler(handleDeleteEvent));

// Planning from tasks: suggested slots, then a plan turned into events
router.get('/tasks/ghost-placements', asyncHandler(handleGetGhostPlacements));
router.post('/plan/preview', asyncHandler(handlePreviewPlan));
router.post('/plan/apply', asyncHandler(handleApplyPlan));
// The tasks themselves, so Planning works where the Tasks app is disabled
router.use('/tasks', taskRecordsRouter);

// Masks
router.get('/masks', asyncHandler(handleListMasks));
router.post('/masks', asyncHandler(handleCreateMask));
router.patch('/masks/:maskId', asyncHandler(handleUpdateMask));
router.delete('/masks/:maskId', asyncHandler(handleDeleteMask));

// Geocode proxy
router.get('/geocode', asyncHandler(handleGeocode));

export { router as calendarRouter };
