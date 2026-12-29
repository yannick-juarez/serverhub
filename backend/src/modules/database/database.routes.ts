import { Router } from 'express';
import {
	handleGetLabelKeywords,
	handleGetSourceExplorer,
	handleSetLabelKeywords,
	handleRowLabels,
	handleSearchSource,
	handleInsertTableRow,
	handleRunSourceSql,
	handleTablePreview,
	handleTableStructure,
} from './database.controller';
import { requireAuth } from '../../middleware/auth';
import { asyncHandler } from '../../middleware/asyncHandler';

const router = Router();

router.use(requireAuth);

/** GET /api/db/sources/:dbId/explorer */
router.get('/sources/:dbId/explorer', asyncHandler(handleGetSourceExplorer));

/** GET /api/db/sources/:dbId/preview?database=&table=&limit=200 */
router.get('/sources/:dbId/preview', asyncHandler(handleTablePreview));

/** GET /api/db/sources/:dbId/structure?database=&table= */
router.get('/sources/:dbId/structure', asyncHandler(handleTableStructure));

/** GET /api/db/sources/:dbId/search?q=&mode=quick|full&database= */
router.get('/sources/:dbId/search', asyncHandler(handleSearchSource));

/** POST /api/db/sources/:dbId/query */
router.post('/sources/:dbId/query', asyncHandler(handleRunSourceSql));

/** GET / PUT /api/db/label-keywords: column names that label linked rows, most telling first. */
router.get('/label-keywords', asyncHandler(handleGetLabelKeywords));
router.put('/label-keywords', asyncHandler(handleSetLabelKeywords));

/** POST /api/db/sources/:dbId/labels: labels of referenced rows, for links between tables. */
router.post('/sources/:dbId/labels', asyncHandler(handleRowLabels));

/** POST /api/db/sources/:dbId/insert */
router.post('/sources/:dbId/insert', asyncHandler(handleInsertTableRow));

export { router as databaseRouter };
