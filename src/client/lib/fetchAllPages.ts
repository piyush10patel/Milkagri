import { api } from '@/lib/api';

interface Page<T> {
  data: T[];
  pagination?: { page: number; totalPages: number };
}

/**
 * Loads every page of a paginated list endpoint. The server caps a page at
 * 100 rows, so asking for `limit=500` silently returned only the first 100 —
 * pickers built on that were missing customers.
 */
export async function fetchAllPages<T>(url: string, maxPages = 50): Promise<T[]> {
  const separator = url.includes('?') ? '&' : '?';
  const items: T[] = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await api.get<Page<T>>(`${url}${separator}page=${page}&limit=100`);
    items.push(...(response.data ?? []));
    const totalPages = response.pagination?.totalPages ?? 1;
    if (page >= totalPages || (response.data ?? []).length === 0) break;
  }
  return items;
}
