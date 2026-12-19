import { type RefObject, useEffect, useState } from "react";

/**
 * AuraForge: the Mods page's width below which the Properties panel floats over the table as a
 * drawer, rather than taking its own room beside it and squeezing the columns.
 */
export const DRAWER_BELOW = 1000;

/**
 * Whether the element is narrower than `below`, kept up as it resizes. An element not laid out
 * yet, measuring 0, isn't counted as narrow.
 */
export const useIsNarrow = (ref: RefObject<HTMLElement | null>, below = DRAWER_BELOW) => {
  const [narrow, setNarrow] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) {
      return undefined;
    }
    const measure = () => {
      const width = element.clientWidth;
      setNarrow(width > 0 && width < below);
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [below, ref]);

  return narrow;
};
