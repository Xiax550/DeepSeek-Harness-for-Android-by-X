import { createHash } from 'node:crypto';
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function convertLegacyMemory(rows) {
  if (!Array.isArray(rows)) throw new Error('Legacy records must be an array');
  return rows.map(row => {
    if (typeof row.id !== 'string' || typeof row.workspace !== 'string' || typeof row.content !== 'string') throw new Error('Invalid legacy record');
    const meta = { level: row.level, project: row.project, keywords: row.keywords, importance: row.importance, source: row.source, status: row.status };
    return { changeId: 'legacy-' + hash(row), entityId: 'legacy-' + hash([row.workspace, row.id]), workspace: row.workspace,
      content: row.content, parents: [], deleted: row.status === 'deleted', originDevice: 'legacy-android', updatedAt: Number.isSafeInteger(row.updated_at) ? row.updated_at : 0, metadata: meta };
  });
}
