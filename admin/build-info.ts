export type BuildInfo = {
  programId?: string; programVersion?: string; indexDigest?: string
  searchLayout?: number
  version: string; fingerprint: string; builtAt: string
  works: number; articles: number; characters: number; authors: number
  files: number; indexFiles: number; indexBytes: number; htmlBytes: number
  readMs: number; pagesMs: number; indexMs: number; buildMs: number
}
export type StaticStatus = {
  info: BuildInfo|null; changed: boolean; archiveBytes: number
  running: boolean; stage: string; startedAt: number; elapsedMs: number; error: string
}
