import { useEffect, useRef, useState } from "react";

export const IDLE_MINUTES = 10;
const LIMIT = IDLE_MINUTES * 60_000;
const WARNING = 60_000;
const ACTIVITY = ["pointerdown", "pointermove", "keydown", "input", "wheel", "scroll"];

/**
 * Locks after a time without activity, and warns a minute before. The warning matters most with the
 * calculator open: it is another site's page in a frame, so touches in it cannot be noticed here.
 */
export function AutoLock({ onLock }: { onLock: () => void }) {
  const [warning, setWarning] = useState(false);
  const lock = useRef(onLock);
  useEffect(() => {
    lock.current = onLock;
  });

  useEffect(() => {
    let active = Date.now();
    let locked = false;
    // Compares clock times, because a phone stops timers while it sleeps or shows another app.
    const check = () => {
      const idle = Date.now() - active;
      if (idle >= LIMIT && !locked) {
        locked = true;
        lock.current();
      }
      setWarning(idle >= LIMIT - WARNING);
      return locked;
    };
    const note = () => {
      if (check()) return; // the first touch after too long a break does not count
      active = Date.now(); // the timer then takes the warning away, not before the tap on it has ended
    };
    const enteredFrame = () => document.activeElement instanceof HTMLIFrameElement && note();

    const timer = setInterval(check, 1000);
    for (const type of ACTIVITY) addEventListener(type, note, { capture: true, passive: true });
    addEventListener("blur", enteredFrame);
    addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      for (const type of ACTIVITY) removeEventListener(type, note, { capture: true });
      removeEventListener("blur", enteredFrame);
      removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  if (!warning) return null;
  return (
    <div className="idle" role="alert">
      <span>Locking in less than a minute</span>
      {/* Any touch outside the calculator counts, this one included. */}
      <button className="quiet">Keep going</button>
    </div>
  );
}
