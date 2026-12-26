import WebSocket from "ws";
import type pino from "pino";
import type { AppConfig } from "../config/env.js";
import type { P2PQuakeMessage } from "../types/p2pquake.js";

const HEARTBEAT_INTERVAL_MS = 30_000;
const HANDSHAKE_TIMEOUT_MS = 10_000;

export interface P2PQuakeHandlers {
  onMessage: (message: P2PQuakeMessage) => Promise<void>;
  /** Called on every connection, including reconnects. */
  onConnected: () => void;
}

export class P2PQuakeClient {
  private socket: WebSocket | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private isStopping = false;

  constructor(
    private readonly config: AppConfig,
    private readonly logger: pino.Logger,
    private readonly handshakeTimeoutMs = HANDSHAKE_TIMEOUT_MS
  ) {}

  get isConnected(): boolean {
    return this.socket?.readyState === WebSocket.OPEN;
  }

  start(handlers: P2PQuakeHandlers): void {
    this.isStopping = false;
    this.connect(handlers);
  }

  async stop(): Promise<void> {
    this.isStopping = true;

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }

  private connect(handlers: P2PQuakeHandlers): void {
    this.logger.info({ url: this.config.P2PQUAKE_WS_URL }, "Connecting to P2PQuake websocket");
    const socket = new WebSocket(this.config.P2PQUAKE_WS_URL, { handshakeTimeout: this.handshakeTimeoutMs });
    this.socket = socket;

    socket.on("open", () => {
      this.logger.info("P2PQuake websocket connected");
      this.startHeartbeat(socket);
      handlers.onConnected();
    });

    socket.on("message", (data) => {
      void this.handleMessage(data.toString(), handlers);
    });

    socket.on("error", (error) => {
      this.logger.warn({ err: error }, "P2PQuake websocket error");
    });

    socket.on("close", (code) => {
      this.logger.warn({ code }, "P2PQuake websocket closed");
      if (!this.isStopping) {
        this.scheduleReconnect(handlers);
      }
    });
  }

  private startHeartbeat(socket: WebSocket): void {
    let isAlive = true;
    socket.on("pong", () => {
      isAlive = true;
    });

    const timer = setInterval(() => {
      if (!isAlive) {
        this.logger.warn("P2PQuake websocket stopped responding; reconnecting");
        socket.terminate();
        return;
      }
      isAlive = false;
      socket.ping();
    }, HEARTBEAT_INTERVAL_MS);
    socket.once("close", () => clearInterval(timer));
  }

  private scheduleReconnect(handlers: P2PQuakeHandlers): void {
    if (this.reconnectTimer) {
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect(handlers);
    }, this.config.P2PQUAKE_RECONNECT_DELAY_MS);
  }

  private async handleMessage(
    message: string,
    handlers: P2PQuakeHandlers
  ): Promise<void> {
    let parsed: unknown;

    try {
      parsed = JSON.parse(message);
    } catch (error) {
      this.logger.warn({ err: error, message }, "Failed to parse P2PQuake message");
      return;
    }

    if (!parsed || typeof parsed !== "object") {
      return;
    }

    const event = parsed as P2PQuakeMessage;
    if (this.config.P2PQUAKE_LOG_INCOMING) {
      this.logger.info(
        {
          code: event.code,
          id: event.id ?? null,
          receivedTime: event.time ?? null,
          issue: "issue" in event ? event.issue : null
        },
        "Observed incoming P2PQuake websocket event"
      );
    }

    try {
      await handlers.onMessage(event);
    } catch (error) {
      this.logger.error({ err: error, id: event.id ?? null }, "Failed to handle P2PQuake event");
    }
  }
}
