import { useCallback, useEffect, useState } from "react";
import { api, type Status } from "../api/client";

/**
 * The server's status: the model, its tools, and your current run. Loads on mount.
 *
 * @returns the status (null until it loads), setStatus, any error, and refreshStatus to load it
 *   again
 */
export function useStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.getStatus());
      setError(null);
    } catch (requestError) {
      setError((requestError as Error).message);
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  return { status, setStatus, error, refreshStatus };
}
