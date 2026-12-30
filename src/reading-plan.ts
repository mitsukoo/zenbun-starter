// Counts in the collection are Unicode code points. Only the final offsets for
// String.slice and DOM ranges use UTF-16.
const target = 1000
const maxPage = 1400
const maxSections = 8

export function partCount(chars: number): number {
  if (!chars) return 0
  return chars <= maxPage ? 1 : Math.max(2, Math.round(chars / target))
}

// Call once per work. Minimize the total squared deviation, so an awkward tail
// can borrow a section from an earlier page. Keep the request count bounded.
export function pageSpans(lengths: readonly number[]): { start: number, end: number }[] {
  const n = lengths.length
  const cost = new Float64Array(n + 1)
  const next = new Uint32Array(n)
  for (let i = n - 1; i >= 0; i--) {
    if (!Number.isSafeInteger(lengths[i]) || lengths[i] < 1) throw Error('節の文字数が不正です。')
    if (lengths[i] > maxPage) {
      // A long search section has its own internal reading pages.
      next[i] = i + 1
      cost[i] = cost[i + 1]
      continue
    }
    cost[i] = Infinity
    let size = 0
    for (let j = i; j < n && j < i + maxSections; j++) {
      size += lengths[j]
      if (size > maxPage) break
      const score = (size - target) ** 2 + cost[j + 1]
      if (score < cost[i]) {
        cost[i] = score
        next[i] = j + 1
      }
    }
  }
  const spans = []
  for (let start = 0; start < n; start = next[start]) spans.push({ start, end: next[start] })
  return spans
}

// Divide a long section near a sentence or paragraph boundary. Never trim text.
export function splitOffsets(body: string): number[] {
  const chars = Array.from(body)
  const count = partCount(chars.length)
  if (count <= 1) return count ? [0] : []
  const offsets = [0]
  let start = 0, units = 0
  for (let remaining = count; remaining > 1; remaining--) {
    const aim = start + Math.round((chars.length - start) / remaining)
    let end = aim, best = Infinity
    // Bound drift from the ideal cumulative position, including the last page.
    const ideal = Math.round(chars.length * (count - remaining + 1) / count)
    for (let p = ideal - 120; p <= ideal + 120; p++) {
      if (/[。！？!?、」』）】…\n\r\p{M}]/u.test(chars[p])) continue
      const before = chars[p - 1]
      const penalty = before === '\n' ? -12 : /[。！？!?」』）】]/.test(before) ? 0 :
        /[、，,；;\s]/.test(before) ? 125 : 250
      const score = penalty + Math.abs(aim - p)
      if (score < best) {
        best = score
        end = p
      }
    }
    for (; start < end; start++) units += chars[start].length
    offsets.push(units)
  }
  return offsets
}
