export type Draft = { title: string; author: string; body: string; sourceUrl: string }
export type Work = {
  id: string; title: string; author: string; chars: number; parts: number
  version: number; updatedAt: string; deleted: boolean; original: boolean
}
export type Detail = Draft & Work & { lengths: number[] }
export type HistoryAction = 'import' | 'add' | 'baseline' | 'edit' | 'trash' | 'undelete' | 'restore'
export type Revision = Work & { action: HistoryAction; restoredFrom: number | null }
export type Hit = { id: string; excerpt: string }
export class AdminError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
