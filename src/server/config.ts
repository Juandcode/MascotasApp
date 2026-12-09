export type ServerConfig = {
  port: number;
  uploadsConfigured: boolean;
  authConfigured: boolean;
};

export function loadServerConfig(): ServerConfig {
  const port = Number(process.env.PORT ?? 5001);
  if (!Number.isInteger(port) || port <= 0) {
    throw new Error("PORT must be a positive integer");
  }

  return {
    port,
    uploadsConfigured: Boolean(
      process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID && process.env.S3_SECRET_ACCESS_KEY,
    ),
    authConfigured: Boolean(process.env.CLERK_SECRET_KEY?.trim()),
  };
}
