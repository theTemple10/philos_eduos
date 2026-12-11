'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '@/lib/api/client';

/**
 * GET a JSON endpoint and keep it fresh with `refetch`. `path` null skips
 * the request (e.g. until a choice is made). Errors are reported, not thrown.
 */
export function useApi<T>(path: string | null, params?: Record<string, string>) {
  const [data, setData] = useState<T | null>(null);
  const [isLoading, setIsLoading] = useState(path !== null);
  const [error, setError] = useState<string | null>(null);
  const paramsKey = JSON.stringify(params ?? {});

  const refetch = useCallback(async () => {
    if (path === null) return;
    setIsLoading(true);
    setError(null);
    try {
      setData(await apiGet<T>(path, JSON.parse(paramsKey)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setIsLoading(false);
    }
  }, [path, paramsKey]);

  useEffect(() => { refetch(); }, [refetch]);

  return { data, isLoading, error, refetch };
}
