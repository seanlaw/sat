import { useSyncExternalStore } from "react";

/**
 * Room for the scratch space beside the question, as on a desktop or an iPad on its side. Goes by the
 * window rather than the device's name, so it also follows a resized window. The height rules out a
 * phone on its side.
 */
export const ROOMY = "(min-width: 900px) and (min-height: 560px)";

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const media = matchMedia(query);
      media.addEventListener("change", changed);
      return () => media.removeEventListener("change", changed);
    },
    () => matchMedia(query).matches,
  );
}
