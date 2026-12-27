const CHANGE_DELAY = 1_000;
const VISIBLE_PERIOD = 30_000;
const HIDDEN_PERIOD = 300_000;

type Timer = ReturnType<typeof setTimeout>;

export class Scheduler {
  private visible = true;
  private running = false;
  private runAgain = false;
  private stopped = true;
  private changeTimer: Timer | undefined;
  private periodTimer: Timer | undefined;

  constructor(private run: () => Promise<void>) {}

  start(visible: boolean) {
    this.stopped = false;
    this.visible = visible;
    this.now();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.changeTimer);
    clearTimeout(this.periodTimer);
    this.changeTimer = undefined;
  }

  get isWaiting(): boolean {
    return this.changeTimer !== undefined || this.runAgain;
  }

  changed() {
    if (this.stopped) return;
    clearTimeout(this.changeTimer);
    this.changeTimer = setTimeout(() => this.now(), CHANGE_DELAY);
  }

  setVisible(visible: boolean) {
    if (this.stopped || visible === this.visible) return;
    this.visible = visible;
    if (visible || this.changeTimer !== undefined) this.now();
    else this.plan();
  }

  now() {
    if (this.stopped) return;
    clearTimeout(this.changeTimer);
    this.changeTimer = undefined;
    if (this.running) {
      this.runAgain = true;
      return;
    }
    this.running = true;
    this.run()
      .catch(() => {})
      .finally(() => {
        this.running = false;
        if (this.runAgain) {
          this.runAgain = false;
          this.now();
        } else this.plan();
      });
  }

  private plan() {
    clearTimeout(this.periodTimer);
    if (this.stopped) return;
    this.periodTimer = setTimeout(
      () => this.now(),
      this.visible ? VISIBLE_PERIOD : HIDDEN_PERIOD,
    );
  }
}
