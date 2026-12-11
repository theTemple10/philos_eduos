'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiGet } from '@/lib/api/client';

/** One row of GET /api/invites (src/lib/school/invites.ts, InviteView). */
export type Invite = {
  id: string;
  email: string;
  role: string;
  status: 'pending' | 'used' | 'expired';
  expiresAt: string;
  usedAt: string | null;
  createdAt: string;
  invitedBy: string | null;
  students: { id: string; name: string }[];
};

/** The school's invites, for the roles the signed-in member may issue. */
export function useInvites() {
  const [data, setData] = useState<Invite[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetcher = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setData(await apiGet<Invite[]>('/api/invites'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { fetcher(); }, [fetcher]);

  return { data, isLoading, error, refetch: fetcher };
}
