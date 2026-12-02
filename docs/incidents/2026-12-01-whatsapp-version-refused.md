# Postmortem: WhatsApp stopped accepting the bot's client version

**Date:** 2026-12-01
**Duration:** 4 h 23 min — refused at every login from 07:17 to 11:40 WIB, after fourteen minutes of dropping and reconnecting from 07:03
**Severity:** total outage — bot deaf to every chat, the morning digests skipped, the November recaps included
**Status:** resolved — the bot now looks up the current WhatsApp Web version on every connect ([#130](https://github.com/farulivan/personal-wa-bot/pull/130)); the QR re-scan was needed only because the device had been unlinked by hand during the outage

## Summary

Baileys, the library the bot talks to WhatsApp through, tells WhatsApp at login which version of WhatsApp Web it is. Unless the app passes its own, it sends a number fixed into each release. For rc14, the release we run, that number is `2.3000.1043857760`, from 26 July. WhatsApp turns away clients it considers too old, and late on 30 November (UTC) it started turning away this one.

The bot was connected at the time, so nothing broke at first. At 07:03 WhatsApp dropped the session. The bot got back in, and over the next fourteen minutes it was dropped and let back in four more times. From 07:17 every login was answered with a 405, and the bot was down.

Nothing short of a code change could fix that. Every reconnect, every restart and the redeploy sent the same number and got the same answer. Unlinking the device didn't help either, and it meant the recovery needed a QR scan. The fix asks web.whatsapp.com which version it is serving and sends that, and the bot was back at 11:40, five minutes after it merged.

## Impact

- Bot offline for 4 h 23 min, from 07:17 to 11:40, and unreliable for the fourteen minutes before that.
- Commands sent while it was down got no reply, my own test at 11:08 included. The bot came back as a newly linked device, so none of them were replayed.
- The 08:00 digests were skipped: the daily workout leaderboard and, because it was the 1st, the monthly workout and Quran recaps for November. A digest only catches up within 30 minutes of its slot, and only in a process that was already running at the slot. None of the processes that morning ever connected, so none of them ran it.
- Any prayer reminder that fell in the gap was skipped. Personal reminders wait, and go out once the bot is back.
- The bot had to be linked again with a QR code, because I had unlinked the device at 11:10.
- No data loss. Everything in PostgreSQL was untouched.

## Timeline (WIB)

Times in WIB (UTC+7), Monday 30 November into Tuesday 1 December. Times taken from Railway's log export are when Railway received the line, which can be a few seconds after the bot wrote it.

- **Mon 19:39** (`12:39Z`) — #129 deploys and the socket opens.
- **Tue 03:00** (`20:00Z`) — The nightly restart runs as usual and the socket opens again.
- **Tue 04:53** (`21:53Z`) — A routine reconnect.
- **Tue 05:46** (`22:46Z`) — Other Baileys users report that WhatsApp starts refusing `2.3000.1043857760` at login from about this time ([Baileys #2679](https://github.com/WhiskeySockets/Baileys/issues/2679)). Our socket is already open, so nothing happens yet.
- **Tue 07:03:04** (`00:03:04Z`) — WhatsApp ends the stream with `<stream:error code="503">`. The bot reconnects and the socket opens again within seconds.
- **07:08 to 07:17** — Four more drops, each followed by a socket that opens. The last one opens at 07:17:46.
- **From 07:17** — Every login is refused with `405 Connection Failure`. The bot logs `transient 405`, retries ten times over about three and a half minutes, then exits with `budget exhausted (405)`, and Railway starts it again. The exit lines I pulled cover 11:16 to 11:34, when that happened six times.
- **07:20:56** (`00:20:56Z`) — UptimeRobot emails that `/ready` answers 503. Someone in the group also notices the bot has gone quiet.
- **11:08** — I message the bot to check. No reply.
- **About 11:10** — I unlink the bot's device from the phone, expecting a fresh QR code. None appears: the bot still has its saved session, doesn't know it was unlinked, and every login it tries is refused with the same 405 before WhatsApp can tell it. I restart the service, then redeploy #129. Each new process gets the same 405.
- **11:20** — I commit the fix, after testing it against WhatsApp with a throwaway, never-linked session: the bundled version gets a 405, and the version web.whatsapp.com is serving gets a QR code.
- **11:35:12** — [#130](https://github.com/farulivan/personal-wa-bot/pull/130) merges and Railway deploys it.
- **11:35 to 11:40** — The first login with the live version gets through, and WhatsApp answers it with a logout because of the unlink at 11:10. The bot clears the dead session and shows a QR code, and I scan it.
- **11:40:55** (`04:40:55Z`) — The socket opens on the new link. The bot is back.

## Root cause

### The trigger: a client version WhatsApp no longer accepts

At login every WhatsApp Web client says which version it is, and WhatsApp turns away the versions it considers too old with `<failure reason="405">`. It moves that floor on its own schedule as it ships new versions of WhatsApp Web.

Baileys sends a fixed number unless the app passes its own, and that number only moves when someone merges a version bump into Baileys and cuts a release. A bot opens a bump PR every week. The last one merged was on 29 July, and the seventeen since, from 2 August to 22 November, were all closed without merging. So rc14, released 29 July, still sends the number from 26 July, and so does Baileys `master`.

On 30 November WhatsApp's floor passed that number. A client that was already connected stayed connected until it had to log in again. Ours was dropped at 07:03, got in a few more times, and was refused for good from 07:17. Other Baileys users on #2679 describe the same pattern in the same hour: dropped with a 503, let back in for a few minutes, refused, and every reconnect refused by 00:22 UTC.

The cause is easiest to see with a session that was never linked. On 1 December, from my machine, a socket announcing the bundled `2.3000.1043857760` was closed with `405 Connection Failure`. The same socket announcing `2.3000.1056643362`, the revision web.whatsapp.com was serving, got a QR code.

### Why every restart failed the same way

The reconnect policy treats a 405 like any status it has no special case for: retry with backoff, and after ten failures exit so Railway can start a clean process. That is the right answer for most failures. Here every attempt, in every process, sent the same number, so it could not help. The manual restart and the redeploy did the same thing again.

### Why it took a code change and not a scan

A 405 is about the client, not the link. The session on the volume was still valid. Another Baileys user reports on [Baileys #2942](https://github.com/WhiskeySockets/Baileys/pull/2942) that both of their linked sessions came back on the first login with the live version, with no new pairing. Ours probably would have too, but I can't show it: by the time the fix was live the device had been unlinked, so that first login ended in a logout and a QR code.

## What made it harder

- **Nothing in the logs named the cause.** The bot logged `whatsapp socket closed, reconnecting` with `statusCode: 405` and `reason: "transient 405"`, which reads like a network hiccup. It didn't log which version it had sent, and Baileys has no name for 405 among its disconnect reasons. The cause came from Baileys' source and its issue tracker.
- **The usual fixes don't touch the version.** Restarting, redeploying and unlinking are the right moves for a wedged process, a bad deploy and a dead session. None of them changes the number the bot sends.
- **Unlinking added a misleading symptom.** I expected a QR code afterwards and none came, because the refusal happens before WhatsApp can tell the bot it was unlinked. It also turned the recovery into a scan.
- **There was no upstream fix to take.** On the day, the newest Baileys release was still rc14 from 29 July, and the four open PRs for this had no review.

## What went well

- **The alert worked.** UptimeRobot emailed three minutes after the last good connection, and someone in the group noticed too.
- **`/ready` told the truth.** It turned 503 when the bot lost the connection, which is what the monitor caught.
- **The process failed cleanly.** Nothing crashed and nothing was left half alive. Each process retried on a budget, exited, and was replaced.
- **Nothing was claimed while the bot was down.** The schedulers only start once the socket opens, so no reminder was marked sent without being sent.
- **The fix was quick.** 33 minutes from the failed test at 11:08 to the bot being back at 11:40, the code change included.

## Action items

- [x] Announce the version web.whatsapp.com is serving instead of the one built into Baileys. It is looked up on every connect, with a five-second timeout, and a failed lookup falls back to the last version that worked, then to the built-in one. Done in [#130](https://github.com/farulivan/personal-wa-bot/pull/130).
- [x] Log the version on `whatsapp socket open` and `whatsapp socket closed, reconnecting`, so the next 405 shows which number was refused. Done in #130.
- [x] Write down what a refused version looks like, and that unlinking does not help: README [Troubleshooting](../../README.md#troubleshooting) and the runbook notes in [ADR 0005](../adr/0005-whatsapp-transport.md).
- [ ] When Baileys ships a lookup of its own, check whether ours can go. The one proposed in [Baileys #2942](https://github.com/WhiskeySockets/Baileys/pull/2942) only runs for sockets that don't pass a version, so ours would have to be removed to use it.
