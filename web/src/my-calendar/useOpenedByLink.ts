import { useCallback, useEffect, useState } from "react";

/**
 * A dialog that opens from a link, so other pages and apps can link to it.
 *
 * @param hash the end of its address, like "#my-calendar"
 */
export function useOpenedByLink(hash: string): { isOpen: boolean; close: () => void } {
  const [isOpen, setIsOpen] = useState(window.location.hash === hash);

  useEffect(() => {
    const checkAddress = () => setIsOpen(window.location.hash === hash);
    window.addEventListener("hashchange", checkAddress);
    return () => window.removeEventListener("hashchange", checkAddress);
  }, [hash]);

  const close = useCallback(() => {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setIsOpen(false);
  }, []);
  return { isOpen, close };
}
