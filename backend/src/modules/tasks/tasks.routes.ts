import { Router, type RequestHandler } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import { asyncHandler } from '../../middleware/asyncHandler';
import * as tasks from './tasks.controller';
import { tasksRevision, touchTasks } from './tasks.events';

/** Every change made through the API is one an open board should notice. */
const noteChanges: RequestHandler = (req, res, next) => {
  if (req.method !== 'GET') res.on('finish', () => { if (res.statusCode < 400) touchTasks(environmentIdOf(req)); });
  next();
};

/** Tasks alone, without boards: mounted by both Tasks and Planning. */
const records = Router();
records.use(noteChanges);
records.get('/', asyncHandler(tasks.handleListTasks));
records.post('/', asyncHandler(tasks.handleCreateTask));
records.post('/:taskId/start', asyncHandler(tasks.handleStartTask));
records.post('/:taskId/duplicate', asyncHandler(tasks.handleDuplicateTask));
records.patch('/:taskId', asyncHandler(tasks.handleUpdateTask));
records.delete('/:taskId', asyncHandler(tasks.handleDeleteTask));
records.get('/boards', asyncHandler(tasks.handleListBoards));

const router = Router();

router.use(noteChanges);
router.get('/revision', asyncHandler(async (req, res) => { res.json({ success: true, data: tasksRevision(environmentIdOf(req)) }); }));
router.get('/members', asyncHandler(tasks.handleListMembers));
router.get('/schedule', asyncHandler(tasks.handleGetSchedule));

router.post('/boards', asyncHandler(tasks.handleCreateBoard));
router.patch('/boards/:boardId', asyncHandler(tasks.handleUpdateBoard));
router.delete('/boards/:boardId', asyncHandler(tasks.handleDeleteBoard));
router.post('/boards/:boardId/lists', asyncHandler(tasks.handleCreateList));
router.put('/boards/:boardId/lists/order', asyncHandler(tasks.handleReorderLists));
router.post('/boards/:boardId/labels', asyncHandler(tasks.handleCreateLabel));

router.patch('/lists/:listId', asyncHandler(tasks.handleUpdateList));
router.delete('/lists/:listId', asyncHandler(tasks.handleDeleteList));
router.patch('/labels/:labelId', asyncHandler(tasks.handleUpdateLabel));
router.delete('/labels/:labelId', asyncHandler(tasks.handleDeleteLabel));
router.delete('/comments/:commentId', asyncHandler(tasks.handleDeleteComment));

router.post('/:taskId/move', asyncHandler(tasks.handleMoveTask));
router.get('/:taskId/history', asyncHandler(tasks.handleGetHistory));
router.post('/:taskId/comments', asyncHandler(tasks.handleAddComment));

router.use(records);

export { router as tasksRouter, records as taskRecordsRouter };
