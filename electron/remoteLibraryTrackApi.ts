import type http from "node:http";
import { z } from "zod";
import { LibraryTrackLinkConflictError } from "./libraryTrackLinkManagement";
import { safeReadJsonBody, writeJson } from "./remoteHttpUtils";
import type { RemoteServerOptions } from "./remoteServerTypes";
import { hasRemoteToken } from "./remoteTokenAuth";

const updateSchema = z
  .object({
    canonicalTrackIds: z
      .array(z.string().regex(/^[a-zA-Z0-9:_-]{2,160}$/u))
      .max(20),
    revision: z.number().int().min(0),
  })
  .strict();

type Input = {
  request: http.IncomingMessage;
  response: http.ServerResponse;
  requestUrl: URL;
  options: RemoteServerOptions;
  broadcast: () => void;
};

export async function handleRemoteLibraryTrackApi(input: Input): Promise<void> {
  const { request, response, requestUrl, options, broadcast } = input;
  if (!hasRemoteToken(request, requestUrl, options.token)) {
    writeJson(response, 401, { ok: false, error: "unauthorized" });
    return;
  }

  try {
    if (
      request.method === "GET" &&
      requestUrl.pathname === "/api/library/track-catalog"
    ) {
      if (!options.getLibraryTrackCatalog) {
        writeJson(response, 503, {
          ok: false,
          error: "track_catalog_unavailable",
        });
        return;
      }
      writeJson(response, 200, {
        ok: true,
        result: await options.getLibraryTrackCatalog(),
      });
      return;
    }

    const match = requestUrl.pathname.match(
      /^\/api\/library\/assets\/([a-zA-Z0-9_-]{3,96})\/track-links$/u,
    );
    if (!match) {
      writeJson(response, 404, { ok: false, error: "not_found" });
      return;
    }

    if (request.method === "GET") {
      if (!options.getLibraryTrackLinks) {
        writeJson(response, 503, {
          ok: false,
          error: "track_links_unavailable",
        });
        return;
      }
      writeJson(response, 200, {
        ok: true,
        result: await options.getLibraryTrackLinks(match[1]),
      });
      return;
    }

    if (request.method === "PUT") {
      const parsed = updateSchema.safeParse(await safeReadJsonBody(request));
      if (!parsed.success) {
        writeJson(response, 400, {
          ok: false,
          error: "invalid_payload",
          detail: parsed.error.issues[0]?.message,
        });
        return;
      }
      if (!options.updateLibraryTrackLinks) {
        writeJson(response, 503, {
          ok: false,
          error: "track_links_unavailable",
        });
        return;
      }
      const result = await options.updateLibraryTrackLinks(
        match[1],
        parsed.data,
      );
      writeJson(response, 200, { ok: true, result });
      broadcast();
      return;
    }

    writeJson(response, 405, { ok: false, error: "method_not_allowed" });
  } catch (error) {
    if (error instanceof LibraryTrackLinkConflictError) {
      writeJson(response, 409, {
        ok: false,
        error: error.code,
        current: error.current,
      });
      return;
    }
    writeJson(response, 400, {
      ok: false,
      error:
        error instanceof Error
          ? error.message.slice(0, 160)
          : "track_link_request_failed",
    });
  }
}
