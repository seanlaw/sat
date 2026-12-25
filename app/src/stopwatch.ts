/**
 * Adds up the time a question is on the screen. A gap between two ticks counts for two seconds at most,
 * because timers stop while the device sleeps, and nothing counts while another app or tab is in front.
 */
export class Stopwatch {
  ms = 0;
  private last = 0;

  start(now = Date.now()) {
    this.last = now;
  }

  tick(visible = !document.hidden, now = Date.now()) {
    if (visible && this.last) this.ms += Math.min(Math.max(now - this.last, 0), 2000);
    this.last = now;
  }

  stop() {
    this.last = 0;
  }
}
