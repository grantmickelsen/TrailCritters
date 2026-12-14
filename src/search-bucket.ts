export function searchBucket(term: string) {
  let hash = 0
  for (let i = 0; i < term.length; i++) hash = (hash * 31 + term.charCodeAt(i)) | 0
  return hash & 63
}
