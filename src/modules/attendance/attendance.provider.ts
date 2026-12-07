/**
 * Provider-neutral attendance event boundary.
 *
 * Manual meeting URLs (GOOGLE_MEET / ZOOM links stored on LiveSession) do NOT
 * supply participant join/leave evidence. Real integrations (Zoom webhooks,
 * LiveKit participant events) must implement this adapter and call
 * ingestProviderEvents with verified, signature-checked payloads.
 */

export type ProviderAttendanceEvent = {
  externalEventId: string;
  providerUserKey: string;
  type: "PROVIDER_JOIN" | "PROVIDER_LEAVE";
  occurredAt: Date;
  raw?: unknown;
};

export interface AttendanceProviderAdapter {
  readonly provider: string;
  verifyWebhook(headers: Record<string, string | string[] | undefined>, rawBody: Buffer): void;
  parseEvents(payload: unknown): ProviderAttendanceEvent[];
}

export class UnsupportedManualUrlAdapter implements AttendanceProviderAdapter {
  readonly provider = "MANUAL_URL";
  verifyWebhook(): void {
    throw new Error("Manual meeting URLs do not emit participant events");
  }
  parseEvents(): ProviderAttendanceEvent[] {
    return [];
  }
}
