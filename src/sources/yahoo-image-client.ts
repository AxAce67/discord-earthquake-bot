import type pino from "pino";
import type { AppConfig } from "../config/env.js";
import type { QuakeEvent, QuakeImageResult } from "../types/quake.js";

const NOT_FOUND: QuakeImageResult = { imageUrl: null, detailUrl: null };

/** Finds a ready-made map for when our own cannot be attached. */
export class YahooImageClient {
  constructor(
    private readonly config: AppConfig,
    private readonly logger: pino.Logger
  ) {}

  async findImage(event: QuakeEvent): Promise<QuakeImageResult> {
    // Yahoo names its pages after the JMA event ID.
    const officialId = event.jmaEventId ?? event.eew?.eventId;
    if (!officialId) {
      return NOT_FOUND;
    }
    try {
      const detailUrl = new URL(`/weather/jp/earthquake/${officialId}.html`, this.config.YAHOO_BASE_URL).toString();
      const html = await this.fetchText(detailUrl);
      return html === null ? NOT_FOUND : { imageUrl: parseYahooImageUrl(html), detailUrl };
    } catch (error) {
      this.logger.warn({ err: error, eventId: event.id }, "Failed to fetch Yahoo quake image");
      return NOT_FOUND;
    }
  }

  private async fetchText(url: string): Promise<string | null> {
    const response = await fetch(url, {
      headers: {
        "user-agent": "pwave/0.1"
      },
      signal: AbortSignal.timeout(this.config.YAHOO_HTTP_TIMEOUT_MS)
    });

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(`Yahoo request failed: ${response.status}`);
    }

    return response.text();
  }
}

export function parseYahooImageUrl(html: string): string | null {
  const urls = [...html.matchAll(/(?:src|content)="(https:\/\/[^"\s]+?_(point|area)\.png[^"\s]*)"/g)];
  const find = (kind: string) => urls.find((match) => match[2] === kind)?.[1];
  return find("point") ?? find("area") ?? null;
}
