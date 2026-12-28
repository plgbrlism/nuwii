import { getStore } from "@netlify/blobs";
import { getUser, verifyRequestOrigin } from "@netlify/identity";
import {
  MAX_SYNC_PAYLOAD_BYTES,
  sanitizeSyncEnvelope,
  SyncValidationError,
  syncEnvelopeToStore,
} from "../../src/sync.js";

const STORE_NAME = "nuwii-sync";
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export const config = {
  path: "/api/sync",
  method: ["POST", "DELETE"],
};

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

function blobKeyFor(user) {
  return `users/${user.id}.json`;
}

export function createSyncHandler(deps) {
  return async (req) => {
    try {
      deps.verifyRequestOrigin(req);
    } catch {
      return json({ error: "Cross-origin request refused." }, 403);
    }

    let user = null;
    try {
      user = await deps.getUser();
    } catch {
      user = null;
    }
    if (!user || typeof user.id !== "string" || !USER_ID_PATTERN.test(user.id)) {
      return json({ error: "Sign in required." }, 401);
    }

    if (req.method === "DELETE") {
      try {
        const store = deps.getStore({ name: STORE_NAME, consistency: "strong" });
        await store.delete(blobKeyFor(user));
        return json({ deleted: true });
      } catch (error) {
        console.error("nuwii sync delete failed", error);
        return json({ error: "Could not delete cloud copy." }, 500);
      }
    }

    if (req.method !== "POST") {
      return json({ error: "Method not allowed." }, 405, { Allow: "POST, DELETE" });
    }

    let text;
    try {
      text = await req.text();
    } catch {
      return json({ error: "Could not read request body." }, 400);
    }
    if (new TextEncoder().encode(text).byteLength > MAX_SYNC_PAYLOAD_BYTES) {
      return json({ error: "Sync payload is too large." }, 413);
    }

    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return json({ error: "Request body must be JSON." }, 400);
    }

    let incoming;
    try {
      incoming = sanitizeSyncEnvelope(body?.envelope ?? body);
    } catch (error) {
      if (error instanceof SyncValidationError) {
        return json({ error: error.message }, 400);
      }
      throw error;
    }

    try {
      const store = deps.getStore({ name: STORE_NAME, consistency: "strong" });
      const result = await syncEnvelopeToStore(store, blobKeyFor(user), incoming);
      return json({
        envelope: result.envelope,
        etag: result.etag,
        changed: result.changed,
      });
    } catch (error) {
      console.error("nuwii sync failed", error);
      return json({ error: "Could not sync bookmarks. Try again." }, 500);
    }
  };
}

export default createSyncHandler({ getStore, getUser, verifyRequestOrigin });
