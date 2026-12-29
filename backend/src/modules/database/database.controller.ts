import { Request, Response } from 'express';
import { environmentIdOf } from '../../middleware/environment';
import {
  DEFAULT_LABEL_KEYWORDS,
  fetchRowLabels,
  getLabelKeywords,
  setLabelKeywords,
  fetchTablePreview,
  fetchTableStructure,
  getSourceExplorer,
  insertTableRow,
  runSourceSql,
} from './database.service';
import { searchSource } from './search.service';

export async function handleGetSourceExplorer(req: Request, res: Response): Promise<void> {
  const { dbId } = req.params;
  const data = await getSourceExplorer(dbId, environmentIdOf(req));
  res.json({ success: true, data });
}

export async function handleTablePreview(req: Request, res: Response): Promise<void> {
  const { dbId } = req.params;
  const { database, table, schema } = req.query as { database?: string; table?: string; schema?: string };
  const limit = parseInt((req.query.limit as string) ?? '200', 10);
  const offset = parseInt((req.query.offset as string) ?? '0', 10);

  if (!database || !table) {
    res.status(400).json({ success: false, error: 'database and table are required' });
    return;
  }

  const data = await fetchTablePreview({ dbId, environmentId: environmentIdOf(req), database, table, schema, limit, offset });
  res.json({ success: true, data });
}

export async function handleTableStructure(req: Request, res: Response): Promise<void> {
  const { dbId } = req.params;
  const { database, table, schema } = req.query as { database?: string; table?: string; schema?: string };

  if (!database || !table) {
    res.status(400).json({ success: false, error: 'database and table are required' });
    return;
  }

  const data = await fetchTableStructure({ dbId, environmentId: environmentIdOf(req), database, table, schema });
  res.json({ success: true, data });
}

export async function handleRunSourceSql(req: Request, res: Response): Promise<void> {
  const { dbId } = req.params;
  const { sql, database } = req.body as { sql?: string; database?: string };

  if (!sql) {
    res.status(400).json({ success: false, error: 'sql is required' });
    return;
  }

  const data = await runSourceSql({ dbId, environmentId: environmentIdOf(req), sql, database });
  res.json({ success: true, data });
}

export async function handleInsertTableRow(req: Request, res: Response): Promise<void> {
  const { dbId } = req.params;
  const { database, table, schema, data } = req.body as {
    database?: string;
    table?: string;
    schema?: string;
    data?: Record<string, unknown>;
  };

  if (!database || !table || !data) {
    res.status(400).json({ success: false, error: 'database, table and data are required' });
    return;
  }

  await insertTableRow({ dbId, environmentId: environmentIdOf(req), database, table, schema, data });
  res.status(201).json({ success: true, message: 'Row inserted' });
}

export async function handleSearchSource(req: Request, res: Response): Promise<void> {
  const { dbId } = req.params;
  const { q, mode, database } = req.query as { q?: string; mode?: string; database?: string };
  if (!q || !q.trim()) {
    res.status(400).json({ success: false, error: 'q is required' });
    return;
  }
  const data = await searchSource({
    dbId, environmentId: environmentIdOf(req), q, mode: mode === 'full' ? 'full' : 'quick', database: database || undefined,
  });
  res.json({ success: true, data });
}

export async function handleRowLabels(req: Request, res: Response): Promise<void> {
  const { dbId } = req.params;
  const { database, lookups } = req.body as { database?: string; lookups?: unknown };
  if (!Array.isArray(lookups)) {
    res.status(400).json({ success: false, error: 'lookups is required' });
    return;
  }
  const data = await fetchRowLabels({ dbId, environmentId: environmentIdOf(req), database: database || undefined, lookups });
  res.json({ success: true, data: { results: data } });
}

export async function handleGetLabelKeywords(_req: Request, res: Response): Promise<void> {
  res.json({ success: true, data: { keywords: await getLabelKeywords(), defaults: DEFAULT_LABEL_KEYWORDS } });
}

export async function handleSetLabelKeywords(req: Request, res: Response): Promise<void> {
  const { keywords } = req.body as { keywords?: unknown };
  const saved = await setLabelKeywords(keywords ?? null);
  res.json({ success: true, data: { keywords: saved, defaults: DEFAULT_LABEL_KEYWORDS } });
}
