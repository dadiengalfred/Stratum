import type { Logger } from "./logger.ts";

/**
 * Runs `cleanup` once on SIGINT/SIGTERM, then exits. A second signal, or a
 * cleanup that exceeds `timeoutMs`, forces exit so a hung dependency can't
 * block a container restart.
 */
export function onShutdown(
  logger: Logger,
  cleanup: () => Promise<void>,
  timeoutMs = 10_000,
): AbortSignal {
  const controller = new AbortController();
  let shuttingDown = false;

  const handler = (signal: NodeJS.Signals) => {
    if (shuttingDown) {
      logger.warn({ signal }, "forced exit");
      process.exit(1);
    }
    shuttingDown = true;
    logger.info({ signal }, "shutting down");
    controller.abort();

    const timer = setTimeout(() => {
      logger.error({ timeoutMs }, "shutdown timed out");
      process.exit(1);
    }, timeoutMs);
    timer.unref();

    cleanup().then(
      () => process.exit(0),
      (error: unknown) => {
        logger.error({ err: error }, "shutdown cleanup failed");
        process.exit(1);
      },
    );
  };

  process.on("SIGINT", handler);
  process.on("SIGTERM", handler);
  return controller.signal;
}
