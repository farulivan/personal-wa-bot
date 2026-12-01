import { describe, expect, it } from 'vitest';
import type { WAVersion } from '@whiskeysockets/baileys';
import { createWaWebVersionSource, formatWaWebVersion } from './waWebVersion.js';
import type { VersionLookupResult } from './waWebVersion.js';

/** The rc14 constant WhatsApp started refusing late on 2026-11-30 (UTC). */
const BUNDLED: WAVersion = [2, 3000, 1043857760];
/** What web.whatsapp.com was serving on 2026-12-01. */
const LIVE: WAVersion = [2, 3000, 1056643362];
const NEWER: WAVersion = [2, 3000, 1056700000];

const found = (version: WAVersion): VersionLookupResult => ({ version, isLatest: true });
// Baileys' own failure shape: it hands back the bundled version and an error.
const failed = (message = 'fetch failed'): VersionLookupResult => ({
  version: BUNDLED,
  isLatest: false,
  error: new Error(message),
});

/** A lookup that answers with each result in turn. */
function scripted(...results: Array<VersionLookupResult | Error>) {
  let call = 0;
  return () => {
    const next = results[call++];
    if (next === undefined) {
      throw new Error('lookup called more often than scripted');
    }
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };
}

describe('createWaWebVersionSource', () => {
  it('uses the live revision when the lookup works', async () => {
    const current = createWaWebVersionSource(scripted(found(LIVE)), BUNDLED);

    expect(await current()).toEqual({ version: LIVE, source: 'live' });
  });

  it('looks up again on every connect, so a long-lived process follows WhatsApp', async () => {
    const current = createWaWebVersionSource(scripted(found(LIVE), found(NEWER)), BUNDLED);

    await current();
    expect(await current()).toEqual({ version: NEWER, source: 'live' });
  });

  it('falls back to the bundled version when the lookup has never worked', async () => {
    const current = createWaWebVersionSource(scripted(failed('timed out')), BUNDLED);

    const resolved = await current();
    expect(resolved).toMatchObject({ version: BUNDLED, source: 'bundled' });
    expect(resolved.error).toEqual(new Error('timed out'));
  });

  it('prefers the last live revision over the bundled one when a later lookup fails', async () => {
    // The bundled version may be the very one WhatsApp is refusing, so a
    // revision that was accepted minutes ago is the better guess.
    const current = createWaWebVersionSource(scripted(found(LIVE), failed()), BUNDLED);

    await current();
    expect(await current()).toMatchObject({ version: LIVE, source: 'lastLive' });
  });

  it('goes back to live once the lookup recovers', async () => {
    const current = createWaWebVersionSource(
      scripted(found(LIVE), failed(), found(NEWER)),
      BUNDLED
    );

    await current();
    await current();
    expect(await current()).toEqual({ version: NEWER, source: 'live' });
  });

  it('treats a lookup that throws like one that failed', async () => {
    const current = createWaWebVersionSource(scripted(new Error('boom')), BUNDLED);

    const resolved = await current();
    expect(resolved).toMatchObject({ version: BUNDLED, source: 'bundled' });
    expect(resolved.error).toEqual(new Error('boom'));
  });
});

describe('formatWaWebVersion', () => {
  it('prints the version the way WhatsApp and the Baileys issues write it', () => {
    expect(formatWaWebVersion(LIVE)).toBe('2.3000.1056643362');
  });
});
