import { useCallback, useEffect, useState } from "react";
import { api, type Status } from "../api/client";

/** The server's status: model, tools and the current run. */
export function useStatus() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setStatus(await api.status());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { status, setStatus, error, refresh };
}
