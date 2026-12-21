import { useEffect, useState } from "react";

/**
 * Whole seconds since the component mounted, ticking up every second.
 */
export function useElapsedSeconds(): number {
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);

  useEffect(() => {
    const ticker = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(ticker);
  }, []);

  return Math.floor((now - startedAt) / 1000);
}
