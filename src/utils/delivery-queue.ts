interface Lane<T> {
  priority: number;
  jobs: Map<string, T>;
}

/**
 * Priority queue that never runs the same key twice at once
 * and keeps only the latest value while a key is waiting.
 */
export class DeliveryQueue<T> {
  private readonly lanes: Lane<T>[] = [];
  private readonly running = new Set<string>();
  private idleWaiters: (() => void)[] = [];

  constructor(
    private readonly concurrency: number,
    private readonly handler: (value: T) => Promise<void>,
    private readonly onError: (error: unknown, value: T) => void
  ) {}

  get size(): number {
    return this.lanes.reduce((total, lane) => total + lane.jobs.size, 0);
  }

  has(key: string): boolean {
    return this.running.has(key) || this.lanes.some((lane) => lane.jobs.has(key));
  }

  /** Unlike `push`, never replaces a newer value that is already waiting. */
  pushIfAbsent(key: string, value: T, priority: number): void {
    if (!this.lanes.some((lane) => lane.jobs.has(key))) {
      this.push(key, value, priority);
    }
  }

  push(key: string, value: T, priority: number): void {
    const waiting = this.lanes.find((lane) => lane.jobs.has(key));
    if (waiting && waiting.priority >= priority) {
      waiting.jobs.set(key, value);
      return;
    }
    waiting?.jobs.delete(key);
    this.laneFor(priority).jobs.set(key, value);
    this.pump();
  }

  idle(): Promise<void> {
    if (this.isIdle()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  private laneFor(priority: number): Lane<T> {
    let lane = this.lanes.find((candidate) => candidate.priority === priority);
    if (!lane) {
      lane = { priority, jobs: new Map() };
      this.lanes.push(lane);
      this.lanes.sort((a, b) => b.priority - a.priority);
    }
    return lane;
  }

  private isIdle(): boolean {
    return this.running.size === 0 && this.size === 0;
  }

  private takeNext(): [string, T] | null {
    for (const { jobs } of this.lanes) {
      for (const [key, value] of jobs) {
        if (!this.running.has(key)) {
          jobs.delete(key);
          return [key, value];
        }
      }
    }
    return null;
  }

  private pump(): void {
    while (this.running.size < this.concurrency) {
      const next = this.takeNext();
      if (!next) {
        return;
      }
      void this.execute(...next);
    }
  }

  private async execute(key: string, value: T): Promise<void> {
    this.running.add(key);
    try {
      await this.handler(value);
    } catch (error) {
      this.onError(error, value);
    } finally {
      this.running.delete(key);
      this.pump();
      if (this.isIdle()) {
        const waiters = this.idleWaiters;
        this.idleWaiters = [];
        waiters.forEach((resolve) => resolve());
      }
    }
  }
}
