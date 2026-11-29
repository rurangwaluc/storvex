export function listingWindow(total, offset, size) {
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(pages, Math.max(1, Math.floor(offset / size) + 1));
  const start = (current - 1) * size;
  return {pages, current, start, end: Math.min(start + size, total)};
}
export function pageNumbers(pages, current) {
  return [...new Set([1, current-1, current, current+1, pages])].filter(n=>n>=1&&n<=pages).sort((a,b)=>a-b);
}
