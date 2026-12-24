// Who may open a picture or a file.
import { canRead, isOwner } from './rules.js';

// The records a file belongs to.
const FILE_OF = `SELECT collection AS c, id, data - 'lines' - 'moveIds' AS d FROM docs WHERE collection = 'items' AND data->>'photo' = $1 AND data->>'photo' <> ''
  UNION ALL SELECT collection, id, jsonb_build_object('wh', data->'wh', 'org', data->'org') FROM docs WHERE collection = 'counts' AND data->'photos' ? $1
  UNION ALL SELECT collection, id, '{}' FROM docs WHERE collection = 'settings' AND data->>'logo' = $1 AND $1 <> ''
  UNION ALL SELECT collection, id, jsonb_build_object('wh', data->'wh') FROM docs WHERE collection = 'inbox' AND data->'files' @> jsonb_build_array(jsonb_build_object('id', $1::text))`;
export const FILE_ROW = "SELECT mime, created_by, created_at > now() - interval '1 day' AS fresh FROM assets WHERE id = $1";

// It opens for who may see a record it belongs to, and for who has just uploaded it. a = its FILE_ROW, whOrgs() = warehouse id -> company.
export async function mayOpen(db, user, id, a, whOrgs) {
  if (isOwner(user) || (a.created_by === user.username && a.fresh)) return true;
  const { rows } = await db.query(FILE_OF, [id]);
  const wo = rows.length ? await whOrgs() : null;
  return rows.some((r) => canRead(user, r.c, r.d, wo, r.id));
}
// Writing a file's id on a record opens the file for everyone who sees the record. So only a file he may open himself can be put there.
export async function mayUse(db, user, id) {
  if (!id || isOwner(user)) return true;
  const a = (await db.query(FILE_ROW, [id])).rows[0];
  return !!a && mayOpen(db, user, id, a, async () => Object.fromEntries((await db.query("SELECT id, data->>'org' AS org FROM docs WHERE collection = 'warehouses'")).rows.map((r) => [r.id, r.org || 'orki'])));
}
