// Partition without discarding punctuation, spaces or supplementary characters.
export function sectionLengths(body: string): number[] {
  const chars = Array.from(body)
  const lengths: number[] = []
  let start = 0
  while (chars.length - start > 450) {
    let end = start + 400
    while (end > start + 180 && !/[。！？\n]/u.test(chars[end - 1])) end--
    if (end === start + 180) end = start + 400
    else while (/[」』”）\n]/u.test(chars[end] ?? '') && end < start + 450) end++
    lengths.push(end - start)
    start = end
  }
  if (start < chars.length) lengths.push(chars.length - start)
  return lengths
}
