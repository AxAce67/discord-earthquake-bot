import { createServer, type AddressInfo } from "node:net";
import pino from "pino";
import { expect, it, vi } from "vitest";
import { P2PQuakeClient } from "../src/sources/p2pquake-client.js";
import { testConfig } from "./fixtures.js";

it("retries when the server accepts the connection but never answers", async () => {
  const onConnection = vi.fn();
  const server = createServer(onConnection);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const client = new P2PQuakeClient(
    testConfig({
      P2PQUAKE_WS_URL: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`,
      P2PQUAKE_RECONNECT_DELAY_MS: "10"
    }),
    pino({ enabled: false }),
    100
  );
  client.start({ onMessage: async () => undefined, onConnected: () => undefined });
  await vi.waitFor(() => expect(onConnection.mock.calls.length).toBeGreaterThan(1), { timeout: 2000 });
  await client.stop();
  onConnection.mock.calls.forEach(([socket]) => socket.destroy());
  server.close();
});
