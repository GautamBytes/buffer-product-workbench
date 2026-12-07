import { createApp } from "./app.js";

const HOST = process.env.HOST ?? "127.0.0.1";
const PORT = Number(process.env.PORT ?? "4173");

const { app, services } = createApp();

const server = app.listen(PORT, HOST, () => {
  // Never log the reviewer passcode itself; only report whether reviewer sign-in is enabled.
  const mode = services.reviewerAuth.isSignInConfigured
    ? "preview-only-until-reviewer-sign-in"
    : "preview-only (BUFFER_REVIEWER_PASSCODE unset)";
  console.log(
    `Buffer Product Workbench running at http://${HOST}:${PORT} (db=${services.wb.dbPath}, queueRev=#${services.planner.getQueueRevision()}, authMode=${mode})`
  );
});

const shutdown = () => {
  server.close(() => {
    services.wb.close();
    process.exit(0);
  });
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
