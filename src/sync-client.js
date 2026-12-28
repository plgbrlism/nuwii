import {
  getSettings,
  getUser,
  handleAuthCallback,
  logout,
  oauthLogin,
  onAuthChange,
} from "@netlify/identity";
import { sanitizeSyncEnvelope, syncEnvelopesEqual } from "./sync.js";

function publicUser(user) {
  if (!user?.id) return null;
  return {
    id: user.id,
    email: typeof user.email === "string" ? user.email : "",
    name: typeof user.name === "string" ? user.name : "",
    pictureUrl: typeof user.pictureUrl === "string" ? user.pictureUrl : "",
  };
}

export class SyncController {
  constructor(options) {
    this.getEnvelope = options.getEnvelope;
    this.applyEnvelope = options.applyEnvelope;
    this.onSynced = options.onSynced || (() => {});
    this.onStateChange = options.onStateChange || (() => {});
    this.canApply = options.canApply || (() => true);
    this.apiUrl = options.apiUrl || "/api/sync";
    this.fetcher = options.fetcher || ((...args) => fetch(...args));
    this.now = options.now || (() => Date.now());
    this.debounceMs = options.debounceMs ?? 700;
    this.pollMs = options.pollMs ?? 60000;
    this.retryBaseMs = options.retryBaseMs ?? 4000;
    this.retryMaxMs = options.retryMaxMs ?? 60000;
    this.auth = options.auth || {
      getSettings,
      getUser,
      handleAuthCallback,
      logout,
      oauthLogin,
      onAuthChange,
    };

    this.state = {
      user: null,
      status: "local",
      error: "",
      pending: false,
      lastSyncedAt: null,
    };
    this.started = false;
    this.destroyed = false;
    this.inFlight = null;
    this.rerun = false;
    this.rerunOptions = null;
    this.pendingApply = null;
    this.authEpoch = 0;
    this.retryAttempt = 0;
    this.debounceTimer = 0;
    this.retryTimer = 0;
    this.pollTimer = 0;
    this.processingCallback = false;
    this.unsubscribeAuth = null;
    this.boundOnline = () => {
      this.clearRetry();
      if (this.state.user) this.syncNow({ reason: "online" });
    };
    this.boundFocus = () => {
      if (!this.state.user) return;
      if (this.now() - (this.state.lastSyncedAt ?? 0) < 5000) return;
      this.syncNow({ reason: "focus" });
    };
    this.boundVisibility = () => {
      if (document.visibilityState === "visible") this.boundFocus();
    };
  }

  emit(patch) {
    this.state = { ...this.state, ...patch };
    this.onStateChange({ ...this.state });
  }

  isSignedIn() {
    return Boolean(this.state.user);
  }

  setUser(user) {
    const normalized = publicUser(user);
    this.emit({ user: normalized });
    return normalized;
  }

  bindWindowEvents() {
    if (typeof window === "undefined") return;
    window.addEventListener("online", this.boundOnline);
    window.addEventListener("focus", this.boundFocus);
    document.addEventListener("visibilitychange", this.boundVisibility);
    this.pollTimer = window.setInterval(() => {
      if (!this.state.user || document.visibilityState !== "visible") return;
      if (this.pendingApply || this.inFlight) return;
      this.syncNow({ reason: "poll" });
    }, this.pollMs);
  }

  subscribeAuth() {
    this.unsubscribeAuth = this.auth.onAuthChange((event, user) => {
      if (this.destroyed || this.processingCallback) return;
      if (event === "logout") {
        if (!this.state.user) return;
        this.authEpoch += 1;
        this.pendingApply = null;
        this.emit({ user: null, status: "local", pending: false, error: "" });
        return;
      }
      if (!user) return;
      const changedUser = !this.state.user || this.state.user.id !== user.id;
      this.setUser(user);
      if (changedUser) this.syncNow({ forceApply: true, reason: "auth" });
    });
  }

  async start() {
    if (this.started) return;
    this.started = true;
    this.bindWindowEvents();
    this.subscribeAuth();

    this.processingCallback = true;
    let callbackResult = null;
    let callbackFailed = false;
    try {
      callbackResult = await this.auth.handleAuthCallback();
    } catch {
      callbackFailed = true;
    }
    this.processingCallback = false;
    if (this.destroyed) return;

    if (callbackResult?.user) {
      this.setUser(callbackResult.user);
      this.emit({ status: "syncing", error: "" });
      await this.syncNow({ forceApply: true, reason: "callback" });
      return;
    }
    if (callbackFailed) {
      this.emit({ status: "error", error: "Sign-in failed. Try again." });
    }

    let user = null;
    try {
      user = await this.auth.getUser();
    } catch {
      user = null;
    }
    if (this.destroyed) return;
    if (!user) {
      this.emit({ status: "local", error: callbackFailed ? this.state.error : "" });
      return;
    }
    this.setUser(user);
    this.emit({ status: "syncing", error: "" });
    await this.syncNow({ forceApply: true, reason: "startup" });
  }

  async signIn() {
    this.emit({ error: "" });
    if (typeof this.auth.getSettings === "function") {
      try {
        const settings = await this.auth.getSettings();
        if (!settings?.providers?.google) {
          this.emit({
            error: "Google sign-in is not enabled for this site yet.",
            status: this.state.user ? this.state.status : "local",
          });
          return;
        }
      } catch {
        this.emit({
          error: "Google sign-in is not available here yet.",
          status: this.state.user ? this.state.status : "local",
        });
        return;
      }
    }
    try {
      this.auth.oauthLogin("google");
    } catch (error) {
      if (/redirect|navigation/i.test(error?.message || "")) return;
      const message =
        error?.name === "MissingIdentityError"
          ? "Google sign-in is not configured on this site yet."
          : "Could not start Google sign-in. Try again.";
      this.emit({ error: message, status: this.state.user ? this.state.status : "local" });
    }
  }

  async signOut() {
    this.clearTimers();
    this.authEpoch += 1;
    this.pendingApply = null;
    this.rerun = false;
    this.rerunOptions = null;
    try {
      await this.auth.logout();
    } catch {
      // The local session is still cleared below so sync never stays half-signed-in.
    }
    this.emit({ user: null, status: "local", pending: false, error: "" });
  }

  async deleteCloud() {
    if (!this.state.user) return false;
    this.emit({ status: "syncing", error: "" });
    let response;
    try {
      response = await this.fetcher(this.apiUrl, {
        method: "DELETE",
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      this.emit({ status: "offline", error: "Offline — could not delete cloud copy." });
      return false;
    }
    if (response.status === 401) {
      this.emit({
        user: null,
        status: "local",
        pending: false,
        error: "Session expired. Sign in again.",
      });
      return false;
    }
    if (!response.ok) {
      const message = await response.json().catch(() => null);
      this.emit({
        status: "error",
        error: message?.error || "Could not delete cloud copy. Try again.",
      });
      return false;
    }
    await this.signOut();
    return true;
  }

  markDirty() {
    if (!this.state.user || this.destroyed) return;
    if (!this.state.pending && this.state.status !== "syncing") {
      this.emit({ pending: true });
    } else if (!this.state.pending) {
      this.emit({ pending: true });
    }
    window.clearTimeout(this.debounceTimer);
    this.debounceTimer = window.setTimeout(() => {
      this.debounceTimer = 0;
      this.syncNow({ reason: "local" });
    }, this.debounceMs);
  }

  clearRetry() {
    window.clearTimeout(this.retryTimer);
    this.retryTimer = 0;
  }

  clearTimers() {
    if (typeof window === "undefined") return;
    window.clearTimeout(this.debounceTimer);
    window.clearTimeout(this.retryTimer);
    this.debounceTimer = 0;
    this.retryTimer = 0;
  }

  scheduleRetry() {
    if (!this.state.user || this.destroyed || this.retryTimer) return;
    const delay = Math.min(this.retryMaxMs, this.retryBaseMs * 2 ** this.retryAttempt);
    this.retryAttempt += 1;
    this.retryTimer = window.setTimeout(() => {
      this.retryTimer = 0;
      if (this.state.user) this.syncNow({ reason: "retry" });
    }, delay);
  }

  handleSyncError(error) {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    const network = error?.name === "TypeError" || offline || error?.network;
    const status = network ? "offline" : "error";
    const errorMessage = network
      ? "Offline — saved here and syncing later."
      : error?.message || "Sync failed. Try again.";
    this.emit({ status, error: errorMessage, pending: this.state.pending });
    this.scheduleRetry();
  }

  async syncNow(options = {}) {
    if (!this.state.user || this.destroyed) return false;
    if (this.inFlight) {
      this.rerun = true;
      this.rerunOptions = options;
      return this.inFlight;
    }

    const epoch = this.authEpoch;
    const user = this.state.user;
    this.emit({ status: "syncing", error: "" });

    const run = (async () => {
      try {
        const localEnvelope = sanitizeSyncEnvelope(this.getEnvelope());
        let response;
        try {
          response = await this.fetcher(this.apiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ envelope: localEnvelope }),
            credentials: "same-origin",
            cache: "no-store",
          });
        } catch (error) {
          error.network = true;
          throw error;
        }
        if (epoch !== this.authEpoch || !this.state.user) return false;

        if (response.status === 401) {
          this.emit({
            user: null,
            status: "local",
            pending: false,
            error: "Session expired. Sign in again.",
          });
          return false;
        }
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          const error = new Error(body?.error || "Sync failed. Try again.");
          error.status = response.status;
          throw error;
        }
        const data = await response.json().catch(() => null);
        if (!data?.envelope) {
          throw new Error("Sync returned an invalid response.");
        }
        const merged = sanitizeSyncEnvelope(data.envelope);
        const currentEnvelope = sanitizeSyncEnvelope(this.getEnvelope());
        if (!syncEnvelopesEqual(localEnvelope, currentEnvelope)) {
          this.rerun = true;
          this.rerunOptions = {
            forceApply: options.forceApply,
            reason: "local-race",
          };
          this.emit({ status: "pending", pending: true, error: "" });
          return true;
        }

        const syncedAt = this.now();
        const info = {
          etag: data.etag ?? null,
          syncedAt,
          changed: Boolean(data.changed),
          reason: options.reason || "auto",
          user,
        };
        const differs = !syncEnvelopesEqual(localEnvelope, merged);
        if (differs) {
          if (options.forceApply || this.canApply()) {
            this.applyEnvelope(merged, info);
          } else {
            this.pendingApply = { envelope: merged, info };
            this.emit({ status: "pending", pending: true, error: "" });
            return true;
          }
        } else {
          this.onSynced(info);
        }

        this.retryAttempt = 0;
        this.clearRetry();
        this.emit({
          status: "idle",
          pending: false,
          error: "",
          lastSyncedAt: syncedAt,
        });
        return true;
      } catch (error) {
        if (epoch !== this.authEpoch || !this.state.user || this.destroyed) return false;
        this.handleSyncError(error);
        return false;
      }
    })();

    this.inFlight = run;
    try {
      return await run;
    } finally {
      if (this.inFlight === run) this.inFlight = null;
      if (this.rerun && !this.destroyed && this.state.user) {
        const nextOptions = this.rerunOptions || { reason: "queued" };
        this.rerun = false;
        this.rerunOptions = null;
        window.setTimeout(() => {
          if (!this.destroyed && this.state.user) this.syncNow(nextOptions);
        }, 0);
      }
    }
  }

  flushPending() {
    if (!this.pendingApply || this.destroyed) return false;
    if (!this.canApply()) return false;
    const { envelope, info } = this.pendingApply;
    this.pendingApply = null;
    this.applyEnvelope(envelope, info);
    this.retryAttempt = 0;
    this.clearRetry();
    this.emit({
      status: this.state.pending ? "pending" : "idle",
      pending: this.state.pending,
      error: "",
      lastSyncedAt: info.syncedAt,
    });
    return true;
  }

  destroy() {
    this.destroyed = true;
    this.clearTimers();
    if (typeof window !== "undefined") {
      window.clearInterval(this.pollTimer);
      window.removeEventListener("online", this.boundOnline);
      window.removeEventListener("focus", this.boundFocus);
      document.removeEventListener("visibilitychange", this.boundVisibility);
    }
    this.unsubscribeAuth?.();
  }
}
