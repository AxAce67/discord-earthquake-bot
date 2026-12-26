import { Client, GatewayIntentBits } from "discord.js";
import { loadConfig, type AppConfig } from "../config/env.js";
import { createDatabase, type SqliteDatabase } from "../storage/database.js";
import {
  DeliveryTimingRepository,
  GuildSettingsRepository,
  QuakeEventRepository,
  QuakeNotificationRepository,
  TsunamiRepository
} from "../storage/repositories.js";
import { createLogger } from "../utils/logger.js";
import { P2PQuakeClient } from "../sources/p2pquake-client.js";
import { JmaClient } from "../sources/jma-client.js";
import { P2PQuakeHistoryClient } from "../sources/p2pquake-history-client.js";
import { YahooImageClient } from "../sources/yahoo-image-client.js";
import { QuakeMergeService } from "../services/quake-merge-service.js";
import { QuakeNotificationService } from "../services/quake-notification-service.js";
import { renderQuakeMap } from "../ui/quake-map.js";
import { renderTsunamiMap } from "../ui/tsunami-map.js";
import { TimingRecorder } from "../services/delivery-timing.js";
import { QuakeIngestService } from "../services/quake-ingest-service.js";
import { TsunamiService } from "../services/tsunami-service.js";
import { DatabaseBackup } from "../services/database-backup.js";
import { HealthServer } from "../services/health-server.js";
import { DeliveryFailureReporter } from "../services/delivery-failure-reporter.js";
import { QuakeConfigService } from "../services/quake-config-service.js";
import { QuakeCommandHandler } from "../commands/quake-command-handler.js";
import { LatestQuakesHandler } from "../commands/latest-quakes-handler.js";
import { SettingsPanelHandler } from "../commands/settings-panel-handler.js";
import { InteractionHandler } from "../interactions/interaction-handler.js";

export interface AppContainer {
  config: AppConfig;
  client: Client;
  backup: DatabaseBackup;
  health: HealthServer;
  configService: QuakeConfigService;
  database: SqliteDatabase;
  ingestService: QuakeIngestService;
  interactionHandler: InteractionHandler;
  logger: ReturnType<typeof createLogger>;
}

export async function createAppContainer(): Promise<AppContainer> {
  const config = loadConfig();
  const logger = createLogger(config);
  const database = await createDatabase(config.DATABASE_URL);

  const client = new Client({
    intents: [GatewayIntentBits.Guilds]
  });

  const settings = new GuildSettingsRepository(database);
  const events = new QuakeEventRepository(database);
  const notifications = new QuakeNotificationRepository(database);
  const timings = new DeliveryTimingRepository(database);
  const p2pquakeClient = new P2PQuakeClient(config, logger.child({ source: "p2pquake" }));
  const historyClient = new P2PQuakeHistoryClient(config);
  const jmaClient = new JmaClient(config);
  const yahooClient = new YahooImageClient(config, logger.child({ source: "yahoo" }));
  const mergeService = new QuakeMergeService(events, logger.child({ service: "merge" }));
  const notificationService = new QuakeNotificationService(
    client,
    settings,
    notifications,
    new DeliveryFailureReporter(client, settings, logger.child({ service: "delivery-failure" })),
    { quake: renderQuakeMap, tsunami: renderTsunamiMap },
    new TimingRecorder(timings),
    logger.child({ service: "notify" })
  );
  const ingestService = new QuakeIngestService(
    config,
    p2pquakeClient,
    historyClient,
    jmaClient,
    yahooClient,
    events,
    timings,
    mergeService,
    new TsunamiService(new TsunamiRepository(database)),
    notificationService,
    logger.child({ service: "ingest" })
  );
  const configService = new QuakeConfigService(settings);
  const settingsPanel = new SettingsPanelHandler(configService, notificationService);
  const latestQuakes = new LatestQuakesHandler(configService, events, notificationService);
  const commandHandler = new QuakeCommandHandler(configService, notificationService, settingsPanel, latestQuakes);
  const interactionHandler = new InteractionHandler(
    client,
    commandHandler,
    settingsPanel,
    latestQuakes,
    logger.child({ service: "interaction" })
  );

  return {
    config,
    client,
    backup: new DatabaseBackup(database, config.DATABASE_URL, logger.child({ service: "backup" })),
    health: new HealthServer(
      { discord: () => client.isReady(), p2pquake: () => p2pquakeClient.isConnected },
      logger.child({ service: "health" })
    ),
    configService,
    database,
    ingestService,
    interactionHandler,
    logger
  };
}
