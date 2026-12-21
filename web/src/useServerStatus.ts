import { useEffect, useState } from "react";
import type { ServerStatus } from "../../src/http/protocol.ts";
import { requestJson } from "../shared/request";

const REFRESH_MS = 30_000;

/**
 * Checks the server now and every 30 seconds, but not while the page is in the background.
 */
export function useServerStatus(): { status: ServerStatus | null; error: string | null } {
  const [status, setStatus] = useState<ServerStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => {
      if (document.hidden) return;
      requestJson<ServerStatus>("/api/server-status")
        .then((latest) => {
          setStatus(latest);
          setError(null);
        })
        .catch((requestError: Error) => setError(requestError.message));
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return { status, error };
}
