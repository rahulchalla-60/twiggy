import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDb } from "./db/client.js";
import { createAuthRepository } from "./modules/auth/auth.repo.js";

const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

function main(): void {
  const config = loadConfig();
  const dbHandle = createDb(config.DATABASE_URL);
  const authRepo = createAuthRepository(dbHandle.db);
  const app = createApp({ db: dbHandle.db, config });

  const runCleanup = (): void => {
    authRepo
      .cleanupExpiredTokensAndEvalUsers()
      .then((counts) => {
        if (counts.deletedTokens > 0 || counts.deletedEvalUsers > 0) {
          console.log("Auth cleanup:", counts);
        }
      })
      .catch((err: unknown) => {
        console.error(
          "Auth cleanup failed:",
          err instanceof Error ? err.message : "Unknown error",
        );
      });
  };

  runCleanup();
  const cleanupTimer = setInterval(runCleanup, CLEANUP_INTERVAL_MS);
  cleanupTimer.unref();

  const server = app.listen(config.PORT, "0.0.0.0", () => {
    console.log(
      `Twiggy Genie server listening on http://localhost:${config.PORT} (${config.NODE_ENV})`,
    );
  });

  const shutdown = (signal: string): void => {
    console.log(`Received ${signal}, shutting down gracefully...`);
    clearInterval(cleanupTimer);
    server.close(() => {
      dbHandle
        .close()
        .then(() => process.exit(0))
        .catch(() => process.exit(1));
    });
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main();
