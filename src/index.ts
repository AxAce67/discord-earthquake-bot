import { createAppContainer } from "./app/container.js";

async function main(): Promise<void> {
  const container = await createAppContainer();
  const { client, config, configService, ingestService, interactionHandler, logger, database, backup, health } = container;

  interactionHandler.register();

  // Without a listener, a connection error would crash the process.
  client.on("error", (error) => logger.error({ err: error }, "Discord client error"));

  client.on("guildDelete", (guild) => {
    void configService
      .update(guild.id, { enabled: false })
      .catch((error) => logger.error({ err: error, guildId: guild.id }, "Failed to disable a removed guild"));
  });

  client.once("clientReady", () => {
    logger.info({ user: client.user?.tag }, "PWave is ready");
    ingestService.start();
  });

  let isShuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    logger.info({ signal }, "Shutting down PWave");
    await ingestService.stop().catch((error) => logger.error({ err: error }, "Failed to stop ingest service"));
    await client.destroy();
    health.stop();
    await backup.stop();
    await database.close().catch((error) => logger.error({ err: error }, "Failed to close database"));
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  backup.start();
  if (config.HEALTH_PORT) {
    await health.start(config.HEALTH_PORT);
  }
  await client.login(config.DISCORD_TOKEN);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});
