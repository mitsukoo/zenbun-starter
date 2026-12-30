import {createHash} from 'node:crypto'
import type {DatabaseSync} from 'node:sqlite'

// Version is monotonic even on restore. Deletions exclude the entire work.
export function fingerprint(db:DatabaseSync){
  const rows=db.prepare("SELECT id,version,updatedAt FROM works WHERE deleted=0 ORDER BY rowid").all()
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex')
}
