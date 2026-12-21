import { z } from "zod";

const bunnyConfigSchema = z.object({
  libraryId: z.string().trim().min(1, "Bunny library ID is required"),
  apiKey: z.string().trim().min(1, "Bunny API key is required"),
  signingKey: z.string().trim().min(1, "Bunny signing key is required"),
  readonlyApiKey: z.string().trim().min(1, "Bunny read-only API key is required"),
  cdnHostname: z.string().trim().min(1, "Bunny CDN hostname is required"),
});

export type BunnyConfig = z.infer<typeof bunnyConfigSchema>;

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

/**
 * Loads and validates the complete Bunny Stream configuration.
 * The CDN hostname defaults to Bunny's standard pull-zone hostname, but can
 * be overridden when a custom hostname is configured.
 */
function normalizeCdnHostname(hostname: string): string {
  let value = hostname.trim();
  if (value.startsWith("https://")) value = value.slice(8);
  else if (value.startsWith("http://")) value = value.slice(7);
  while (value.endsWith("/")) value = value.slice(0, -1);
  return value;
}

export function getBunnyConfig(): BunnyConfig {
  const libraryId = requireEnv("BUNNY_STREAM_LIBRARY_ID");

  const cdnHostname =
    process.env.BUNNY_STREAM_CDN_HOSTNAME?.trim() ||
    `vz-${libraryId}.b-cdn.net`;

  return bunnyConfigSchema.parse({
    libraryId,
    apiKey: requireEnv("BUNNY_STREAM_API_KEY"),
    signingKey: requireEnv("BUNNY_STREAM_SIGNING_KEY"),
    readonlyApiKey: requireEnv("BUNNY_STREAM_READONLY_API_KEY"),
    cdnHostname: normalizeCdnHostname(cdnHostname),
  });
}
