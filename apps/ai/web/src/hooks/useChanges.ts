import { useEffect, useState } from "react";
import { api, type ChangeEntry } from "../api/client";

/**
 * The Changes tab's data: approved changes, newest first. Reloads each time the tab opens.
 *
 * @param tabIsShowing whether the tab is on screen; nothing loads while it's hidden
 * @returns the changes, whether they're still loading, and any error
 */
export function useChanges(tabIsShowing: boolean) {
  const [changes, setChanges] = useState<ChangeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tabIsShowing) return;
    let stopped = false;
    api
      .listChanges()
      .then((response) => {
        if (stopped) return;
        setChanges(response.changes);
        setError(null);
      })
      .catch((requestError: Error) => !stopped && setError(requestError.message))
      .finally(() => !stopped && setLoading(false));
    return () => {
      stopped = true;
    };
  }, [tabIsShowing]);

  return { changes, loading, error };
}
