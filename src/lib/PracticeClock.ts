// A question can be hidden by several things at once (tab, modal, document).
// The view supplies a single visibility decision so one resume cannot undo another pause.
export class PracticeClock {
    private since: number | null = null;
    private total = 0;

    setRunning(running: boolean, now = performance.now()) {
        if (running && this.since === null) this.since = now;
        if (!running && this.since !== null) {
            this.total = this.read(now);
            this.since = null;
        }
    }

    read(now = performance.now()): number {
        return this.total + (this.since === null ? 0 : Math.max(0, now - this.since));
    }
}
