import type { WAVersion } from '@whiskeysockets/baileys';

/** The shape of Baileys' fetchLatestWaWebVersion result. */
export type VersionLookupResult = { version: WAVersion; isLatest: boolean; error?: unknown };

export type ResolvedWaWebVersion = {
  version: WAVersion;
  /**
   * live: looked up just now. lastLive: the lookup failed, so this is the last
   * one that worked. bundled: the lookup has never worked in this process.
   */
  source: 'live' | 'lastLive' | 'bundled';
  /** Why the lookup failed, when it did. */
  error?: unknown;
};

/**
 * Picks the WhatsApp Web version the next socket announces at login.
 *
 * Baileys ships with a fixed version and WhatsApp refuses any client it
 * considers too old with a 405. Late on 2026-11-30 (UTC) it started refusing
 * the one in rc14, and from then on every login the bot tried was refused.
 * Waiting for a library release to bump the number means an outage every time
 * WhatsApp raises the floor, so we ask web.whatsapp.com for the revision it is
 * serving right now, on every connect.
 *
 * A failed lookup is not a reason to stay offline, so it falls back to the
 * last revision that came back from a lookup, and only then to the bundled
 * one. The bundled one is what we sent before this existed.
 */
export function createWaWebVersionSource(
  lookup: () => Promise<VersionLookupResult>,
  bundled: WAVersion
): () => Promise<ResolvedWaWebVersion> {
  let lastLive: WAVersion | undefined;

  return async () => {
    let result: VersionLookupResult;
    try {
      result = await lookup();
    } catch (err) {
      // Baileys catches its own errors and reports isLatest: false, but the
      // connect path must not depend on that staying true.
      result = { version: bundled, isLatest: false, error: err };
    }

    if (result.isLatest) {
      lastLive = result.version;
      return { version: result.version, source: 'live' };
    }

    return lastLive
      ? { version: lastLive, source: 'lastLive', error: result.error }
      : { version: bundled, source: 'bundled', error: result.error };
  };
}

export function formatWaWebVersion(version: WAVersion): string {
  return version.join('.');
}
