import { z } from "zod";

export const eventSetProviderRefSchema = z
  .object({
    id: z.string().min(1).max(180),
    uri: z.string().min(1).max(300),
  })
  .strict();

export const eventSetTrackSchema = z
  .object({
    id: z.string().uuid(),
    position: z.number().int().min(0).max(499),
    canonicalKey: z.string().min(8).max(200),
    recordingMbid: z.string().uuid().nullable(),
    isrcs: z.array(z.string().min(8).max(20)).max(20),
    trackName: z.string().min(1).max(300),
    artistName: z.string().min(1).max(300),
    albumName: z.string().max(300).nullable(),
    originalYear: z.number().int().min(1800).max(2200).nullable(),
    durationMs: z
      .number()
      .int()
      .min(0)
      .max(24 * 60 * 60 * 1000)
      .nullable(),
    providerRefs: z
      .object({
        spotify: eventSetProviderRefSchema.optional(),
        apple: eventSetProviderRefSchema.optional(),
      })
      .strict(),
    metadataProvenance: z.array(z.string().min(1).max(80)).max(20),
  })
  .strict();

export const eventSetVersionSchema = z
  .object({
    contractVersion: z.literal(1),
    id: z.string().uuid(),
    eventSetId: z.string().uuid(),
    versionNumber: z.number().int().min(1),
    status: z.literal("PUBLISHED"),
    sourceType: z.enum(["prompt", "category", "playlist"]),
    sourceRefId: z.string().nullable(),
    prompt: z.string().nullable(),
    vjBrief: z.string().max(2000),
    trackCount: z.number().int().min(1).max(500),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    publishedAt: z.string().nullable(),
    tracks: z.array(eventSetTrackSchema).min(1).max(500),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.trackCount !== value.tracks.length) {
      context.addIssue({
        code: "custom",
        message: "trackCount does not match tracks",
      });
    }
    value.tracks.forEach((track, index) => {
      if (track.position !== index) {
        context.addIssue({
          code: "custom",
          message: "track positions must be contiguous",
          path: ["tracks", index, "position"],
        });
      }
    });
  });

export const eventSetSummarySchema = z
  .object({
    id: z.string().uuid(),
    title: z.string().min(1).max(120),
    vjBrief: z.string().max(2000),
    status: z.literal("PUBLISHED"),
    versionId: z.string().uuid(),
    versionNumber: z.number().int().min(1),
    trackCount: z.number().int().min(1).max(500),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    publishedAt: z.union([z.string(), z.date()]).nullable(),
    updatedAt: z.union([z.string(), z.date()]),
  })
  .strict();

export const eventSetListSchema = z
  .object({
    contractVersion: z.literal(1),
    eventSets: z.array(eventSetSummarySchema).max(500),
    nextCursor: z.string().nullable(),
  })
  .strict();

const liveTrackSchema = z
  .object({
    id: z.string().min(1).max(180),
    uri: z.string().min(1).max(300),
    title: z.string().min(1).max(300),
    artists: z
      .array(
        z
          .object({
            id: z.string().nullable(),
            name: z.string().min(1).max(300),
          })
          .strict(),
      )
      .max(30),
    album: z.string().max(300).nullable(),
    durationMs: z.number().int().min(0),
  })
  .strict();

export const spotifyLiveStatusSchema = z
  .object({
    current: liveTrackSchema.nullable(),
    next: liveTrackSchema.nullable(),
    progressMs: z.number().int().min(0).nullable(),
    isPlaying: z.boolean(),
    sourceTimestamp: z.string(),
    device: z
      .object({
        id: z.string().nullable(),
        name: z.string().min(1),
      })
      .strict()
      .nullable(),
    shuffle: z.boolean(),
  })
  .strict();

export const deviceTokenResponseSchema = z
  .object({
    accessToken: z.string().min(32),
    accessTokenExpiresAt: z.string(),
    refreshToken: z.string().min(32),
    tokenType: z.literal("Bearer"),
    clientKind: z.literal("vj-engine"),
    scopes: z
      .array(
        z.enum([
          "event-sets:read",
          "event-preparations:write",
          "spotify-live:read",
          "spotify-playback:control",
        ]),
      )
      .min(2),
  })
  .strict();

export type EventSetTrack = z.infer<typeof eventSetTrackSchema>;
export type EventSetVersion = z.infer<typeof eventSetVersionSchema>;
export type EventSetSummary = z.infer<typeof eventSetSummarySchema>;
export type EventSetList = z.infer<typeof eventSetListSchema>;
export type SpotifyLiveStatus = z.infer<typeof spotifyLiveStatusSchema>;
export type DeviceTokenResponse = z.infer<typeof deviceTokenResponseSchema>;

export type EventSetPreparationStatus =
  | "not_started"
  | "running"
  | "partial"
  | "ready"
  | "error"
  | "cancelled"
  | "stale";

export interface EventSetPreparationUpdate {
  versionId: string;
  deviceId: string;
  deviceName: string;
  appVersion?: string;
  revision: number;
  status: EventSetPreparationStatus;
  readyTracks: number;
  totalTracks: number;
  poolReady: number;
  poolTarget: number;
  offlineReady: boolean;
  errorCode?: string | null;
}

export interface EventSetTrackPreparationUpdate {
  trackId: string;
  linkedVisualCount: number;
  targetVisualCount: number;
  status: EventSetPreparationStatus;
  sourceKinds: string[];
  errorCode?: string | null;
}
