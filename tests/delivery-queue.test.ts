import { describe, expect, it } from "vitest";
import { DeliveryQueue } from "../src/utils/delivery-queue.js";

describe("DeliveryQueue", () => {
  function setup(concurrency: number) {
    const started: string[] = [];
    const releases: (() => void)[] = [];
    const queue = new DeliveryQueue<string>(
      concurrency,
      (value) => {
        started.push(value);
        return new Promise((resolve) => releases.push(resolve));
      },
      () => undefined
    );
    const release = async () => {
      releases.shift()?.();
      await new Promise((resolve) => setImmediate(resolve));
    };
    return { queue, started, release };
  }

  it("runs urgent work first and keeps only the latest waiting value", async () => {
    const { queue, started, release } = setup(1);
    queue.push("a", "a1", 0);
    queue.push("b", "b1", 0);
    queue.push("b", "b2", 0);
    queue.push("c", "c1", 2);
    for (let i = 0; i < 3; i += 1) await release();
    expect(started).toEqual(["a1", "c1", "b2"]);
    await queue.idle();
  });

  it("never runs the same key twice at once", async () => {
    const { queue, started, release } = setup(5);
    queue.push("a", "a1", 0);
    queue.push("a", "a2", 2);
    expect(started).toEqual(["a1"]);
    await release();
    expect(started).toEqual(["a1", "a2"]);
    await release();
    await queue.idle();
  });

  it("continues after a failure", async () => {
    const errors: unknown[] = [];
    const queue = new DeliveryQueue<string>(1, async (value) => {
      if (value === "bad") throw new Error("failed");
    }, (error) => errors.push(error));
    queue.push("a", "bad", 0);
    queue.push("b", "ok", 0);
    await queue.idle();
    expect(errors).toHaveLength(1);
  });
});
