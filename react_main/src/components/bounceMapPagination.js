export function paginateMaps(maps, page, pageSize) {
  const total = maps.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const current = Math.min(pages, Math.max(1, Math.floor(Number(page)) || 1));
  const start = (current - 1) * pageSize;
  return { maps: maps.slice(start, start + pageSize), page: current, pages, total };
}
