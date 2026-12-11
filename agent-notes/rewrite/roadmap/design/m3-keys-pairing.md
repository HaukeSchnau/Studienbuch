# Gerät koppeln: design (M3.keys PR 3)

Draft of 11.12.2026 for Hauke, revised the same day after two review rounds and a check of the
second round's fixes (see "Changes after review round 1", "round 2" and "the check"). It designs "Gerät koppeln": a student whose notebook is open on
one device opens it on a new one by reading a code off the new device's screen, without the
Notfallkarte or a passkey. It builds on #229 (Geräte, "Gerät entfernen", ADR 0033), #245
(renewing R after a removal, ADR 0036), read at `m3/key-renewal` 1db2df9b, and #215 (the app lock,
on main). The key model is `recovery.md` (ADR 0026); `encryption.md` section 8 and `recovery.md`
"Pairing (M3)" sketched the channel, and this document replaces that sketch where the two differ.
The HTML page beside this file (`m3-keys-pairing.html`) shows the flow, the screens and the
questions. The ADR draft is `m3-keys-pairing-adr.md`; it takes the next free number when 3a merges
(0037 today: three branches use 0033, and 0034 to 0036 are taken).

## The design on one page

- **The new device shows a code, and a device that holds the key reads it.** Phones scan it;
  a browser types it. The QR code and the text under it carry the same 13 characters,
  `K7M2-9QXA-P3RTZ`, so a browser without a camera pairs on either side. The 13th character
  catches every single typo and every swapped pair of neighbours on the old device, before
  anything is sent.
- **The code never reaches the server.** It holds 30 random bits (`psk`) and a 30-bit fingerprint
  of the new device's one-time X-Wing key and label. The fingerprint is an Argon2id hash with
  64 MiB, so finding another key that matches it costs 2^30 of those hashes. The old device checks
  the fingerprint, seals R to that key with `psk` mixed in, signs the offer with the account's
  identity key, and the server relays it. Whoever serves the app's code can still take R, which
  is `encryption.md`'s code-delivery limit and holds for every unlock.
- **The server learns no key, and can't swap or plant one except by guessing:** 2^-30 per try,
  about one in a billion, and a code typed once gives it two tries; each retype on another device
  or after an app restart adds one. A wrong guess burns the code
  where the student sees it. A captured transcript is safe against a later quantum computer,
  because X-Wing's ML-KEM half protects it.
- **Only the device that opened a pairing, or the clock, ends it.** Another sign-in to the account
  gets "busy" for those five minutes, even after it signs the new device out or makes the key
  renew. So someone who knows the password and sees the code can't put their own device in its
  place.
- **The student confirms on the old device:** "Chrome auf Windows hinzufügen?" The new device
  needs a sign-in from the last ten minutes, which a new device always has, and the old device
  asks for its owner's Face ID or screen lock where it has one, as WhatsApp does, from the first
  release on.
- **The new device receives R at the newest generation and nothing more.** It then makes its own
  device wrapper, exactly as after a Notfallkarte unlock. #245 keeps every space's current key box
  sealed to the newest generation, so R alone opens the whole history.
- **Removing a device also removes the devices it paired** in its last seven days, unless the
  student unticks them, in the same step and with one renewal, so a stolen phone's pairings go
  with it.
- **Two PRs.** 3a pairs by code with the QR shown and typed, and the owner check. It changes JS
  only, but the app has no over-the-air updates until our own update server (D94, M5.16), so it
  reaches phones with the next store build and the web at deploy. 3b adds the camera.

## Questions for Hauke

Each is built as recommended unless he says otherwise.

1. **One short code for scanning and typing.** The QR code holds the same 13 characters a person
   can type: 12 for the secret and the fingerprint, and one check character. The cost: against
   the server, each try succeeds with about one in a billion (2^-30), and a code typed once gives
   it two tries, instead of the 2^-128 that `recovery.md`'s 56-byte QR code gave. A server that
   also has a photo of the code needs about 60 GPU-hours inside the ten minutes a code can be
   checked to swap the key (a 1% chance takes about 4 GPUs for those ten minutes), or can plant a
   fake key; a code the student types long after it left the screen gives it that whole time. Everything else stays, including the protection against a later quantum computer.
   The alternative: a long QR code for scanning, and the 13-character code only when the student
   asks for it on the new device because the old one can't scan. The mode is bound into the
   pairing, so a scanned pairing never accepts a typed code, and scanned pairings hold at 2^-128
   per try.
   It costs a second code format and a button, and matters only from 3b on, because 3a has no
   scanner. **Recommendation: one 13-character code.** Bluetooth pairing works at one in a
   million per attempt, and WhatsApp's typed linking code is 8 characters. Decide before 3b.
2. **Who proves what before the key moves.** The new device must have signed in during the last
   ten minutes (`Pairing.open`). The old device asks for Face ID, a fingerprint or the screen lock
   before "Hinzufügen" sends the key, with the module of the app lock (#215, on main), from 3a on;
   a browser has no such check. Alternatives: a fresh sign-in on the old device ("Kurz
   bestätigen"), as "Gerät entfernen" needs; or no check beyond being unlocked. A fresh sign-in on
   the old device adds nothing here: whoever signs in the new device already proved the same
   credential. **Recommendation: fresh sign-in on the new device, owner check on the old one.**
3. **The question on the old device names the new device** ("Chrome auf Windows hinzufügen?").
   The new device sends a label from a fixed list with `Pairing.open`: "<Browser> auf
   <Betriebssystem>" on the web, "Studienbuch-App auf iOS" or "auf Android" in the app. The server
   accepts only labels from that list and keeps it five minutes, and the label is inside the
   code's fingerprint, so the server can't change it. The server receives this coarse label as the
   device chose it; Better Auth's stored user agent says about as much. It proves nothing
   against a modified app, but it stops the likely phishing case: someone who knows Lena's
   password sends her a code from their laptop, and her phone asks about Windows while she holds
   her iPad. WhatsApp shows the name and place of the device it links.
   **Recommendation: name it.** The alternative is "Neues Gerät hinzufügen?" with no name.
4. **The web types, and only phones scan, in v1.** `expo-camera` scans on the web too, through
   the `barcode-detector` polyfill built on a WebAssembly ZXing reader, plus a camera permission
   prompt in the browser. Typing 13 characters on a laptop is quicker than holding a phone up to
   its webcam. **Recommendation: no camera on the web for now.** It's a small follow-up if
   students ask.
5. **"Gerät entfernen" removes the devices that device paired, too.** When Lena removes her lost
   phone, the sheet lists every device the phone paired in its last seven days, and the devices
   those paired, ticked: "Auch entfernen: Chrome auf Windows, von diesem Gerät gekoppelt am
   11.12." The server removes them in the same step, except the ones she unticked; if the phone
   paired another device after the sheet opened, the sheet refreshes first. The device Lena is
   holding is never on the list: if the phone paired it, it stays, and she signs it out herself. Without it, a thief who paired their
   laptop from the stolen phone keeps the notebook through the renewal, because the renewal seals
   to every device still signed in. `recovery.md` already does the same for Notfallkarten and
   passkeys the lost device added. Two limits: the list comes from the server, so it helps only
   while the server is honest (ADR 0026), and a paired device that signed in again since
   ("Kurz bestätigen") has a session the server can't link to the pairing, as ADR 0036 concedes
   for a thief who holds R and signs in again. Alternatives: list them unticked, or don't list
   them and rely on the alert. **Recommendation: list them, ticked.**

## Changes after the check of round 2's fixes

A check of the round-2 fix commit (GPT 6.2 Sol at high, `reviews/pairing-design-r2-check.md`)
found two more blockers, six shoulds and a nit, all in that commit's new mechanisms. Fixed:

- **The ten minutes rested on the server's expiry (blocker).** The new device took its display
  deadline from `open`'s answer, so an operator could keep a code on screen for an hour. Now the
  new device hides a code five minutes after it made it, by its own clock, whatever the server
  says, and the old device checks its five minutes before the comparison and again before it
  seals or retries.
- **A paired device could survive through a signed-out one (blocker).** With A pairing B and B
  pairing C, B signing out cut the chain. The removal now walks the account's seven-day pairing
  events through ended sessions, then ends the live ones.
- **The removal could end a device the student never saw, or her own (should).** It now compares
  the live candidates with the list the sheet showed and answers `Changed` so the sheet refreshes,
  and it never ends the caller's own session, as `SignedInDevices.remove` already refuses.
- **`Keys.state` could mix two moments (should).** It reads the records and the renewal flag
  separately, so a rotation between the reads looks like "newest is g, nothing due". 3a makes it
  read in one transaction under the account lock for share.
- **After "Gesendet", nobody re-offers (should).** When a renewal clears an offer the new device
  hadn't received, `wait` tells it, and it asks for a new code; an old device still on its screen
  retries with the same code after `Stale`.
- **3a doesn't ship over the air (should).** `apps/app/app.config.ts` sets `updates.enabled: false`
  until D94's update server (M5.16). 3a is a store release, and it needs #215 from main as well as
  #245.
- **Restarts were left out of the counts (should).** A restarted app forgets its attempts and their
  start time, so each retype after a restart, or on another device, is one more try. The summary,
  section 1 and section 10 now say so.
- **Real entries don't reliably reveal a plant (should).** The server can feed a planted device a
  consistent empty notebook whatever the real one holds. Section 10 now says detection isn't
  guaranteed.
- **The label is the device's choice (nit).** The design says the server receives a coarse label
  the device chose.

The check confirmed the signed offer, the scan and typed modes, and the search figures (four GPUs
for ten minutes give 1.1%, one GPU for a day 33%).

## Changes after review round 2

Review round 2 (GPT 6.2 Sol at high, `reviews/pairing-design-r2.md`) asked for changes: four
blockers, four shoulds and a nit. All are fixed; the list says where a fix differs from the
proposal.

- **A copied code had no authenticated expiry (blocker).** The server could stall the old
  device's `find` while it searched, or a student could type a code long after its screen closed.
  The old device now accepts a code for five minutes from its first entry on that device, by its
  own clock, and compares only inside that time. With the new device showing a code for at most
  five minutes, a code typed from a live screen can be checked for at most about ten minutes after
  it first appeared, and the search figures below use that window. A code typed after its screen
  closed gives an attacker who copied it the time until it's typed, which section 10 says. I
  didn't put a deadline into the code itself, as the review offered: it needs both devices' clocks
  to agree, which turns a skewed clock into a failed pairing, for a case the old device's question
  already tells students to avoid ("gerade von seinem Bildschirm abgelesen").
- **Removing a lost device could leave its pairing in place (blocker).** The removal sheet was
  computed when it opened, the app removed devices one call at a time, and a renewal could run in
  between. Now `Devices.remove` takes the device and the paired devices the student unticked
  (`keep`), and in one transaction under the exclusive account lock ends the device and every
  live session it paired, following pairings of those, except the kept ones, and makes one
  renewal due. A device the phone paired after the sheet opened goes too. Following a device
  across a new sign-in isn't possible: ADR 0036 rejected binding a wrapper to a replacement
  session because only the device knows which session replaced which. So the design says the
  limit (question 5, section 10) instead of promising it.
- **The operator got more than one try per code (blocker).** The bound is now stated per try: one
  comparison on each old device the code is typed into and one opening on the new device, each
  2^-30, so a code typed once gives two tries (2^-29). Each local limit is atomic: the old device
  runs one attempt per code, and a second submission of the same code, at the same moment or
  later, joins it or is refused; after the comparison, retries of the offer reuse the checked key
  and never call `find` again. The new device marks its one opening before it starts. The claim
  that no number of `psk` guesses helps is now scoped to an offer sealed to the new device's own
  key: a server whose swapped key passed the check owns that key and finds `psk` offline in about
  2^29 cheap tries, so a passed swap means R.
- **3a shipped without the owner check (blocker).** The owner check moves into 3a. #215's app lock
  is on main with `expo-local-authentication`, so every binary that receives 3a's update has the
  module.
- **Which side retries when a renewal interrupts an offer (should).** `wait` sends an offer only
  when, in the same read, its generation is the newest, no renewal is due, and both the opener's
  and the offerer's sessions last. So a renewal after the offer holds it back until `rotate`
  clears it and the old device offers again at the new generation, with the same code, because
  the new device never opened the old offer. If the new device did open one and finds a newer
  generation or a due renewal in `Keys.state`, it treats that as its failed opening and asks for a
  new code. Better Auth deletes sessions without the account lock, so the removal guarantee rests
  on the `paired` event, written with the offer, rather than on ordering.
- **Anyone signed in could post a garbage offer (should).** The offer now carries a signature by
  the identity key (AIK) of its generation over the pairing, the new device's key and the
  ciphertext, and the server verifies it against that generation's key record before it stores
  the offer or writes the `paired` event. So only a device holding R can make an offer, take the
  new device's one opening, or set off the alert, and "an offer needs a device that holds R" in
  section 6 is now true.
- **A planted notebook can look normal (should).** Section 10 now says the plant is noticed only
  if something looks wrong, which on a new or empty notebook it may not. A device that already
  holds a key record, as one behind a renewal does, now accepts a pairing only along the key chain
  from that record. A first device has nothing to check against.
- **The long-QR alternative was misstated (should).** A typed fallback doesn't have to weaken the
  scanned path: the student can ask for the short code on the new device, which replaces the
  pairing with one in typed mode. Question 1 and the ADR now state that alternative and its cost.
- **The label could carry more than the user agent (nit).** The label comes from a fixed list the
  server checks (question 3).

The reviewer also confirmed what held: the slot rule against every Better Auth path that ends a
session, the check symbol's numbers, the CPace trade, the session join for offers, and the
measurements it could rerun. It noted that quick-crypto's Argon2id defaults to three passes, so
the adapter sets one pass explicitly.

## Changes after review round 1

Review round 1 (Opus 5.5 xhigh, `reviews/pairing-design-r1.md`) asked for changes: one blocker
(F1), three shoulds (F2 to F4) and three nits (F5 to F7). Every finding is fixed as proposed,
except where the list says how and why the fix differs. Round 2 refined F2, F4 and F5 further.

- **F1, someone with the password and a view of the code grinds a matching key (blocker).**
  Fixed in two layers, as proposed, with two refinements.
  - *The slot.* `Pairing.open` from another session now answers `Busy` while the account's pairing
    is unexpired, and only the opening session or the clock ends a pairing. The review named one
    way to free the slot, the cascade from removing the new device. Two more existed: Better Auth
    ending the new device's session on its own endpoints (`/revoke-other-sessions` and
    `/revoke-sessions`, which any session of the account may call, and a password change), and
    `Keys.rotate`, which deleted open pairings. The rotate path was exploitable: the attacker
    removes any of Lena's devices, which makes a renewal due; her old device renews as its first
    step when she types the code, deletes the pairing, and then fetches the account's pairing a
    few milliseconds later, which an attacker who keeps calling `open` has just replaced. So
    `opened_by_session` has no foreign-key action, a pairing whose opener was signed out keeps the
    slot until it expires, and `rotate` clears the offer but keeps the pairing. With an honest
    server this closes the attack outright, not just by cost.
  - *The fingerprint.* `commit` is now Argon2id, as proposed, with 64 MiB and one pass. It covers
    what the slot can't: a code the student types after its screen closed, a bug in the slot
    rule, and an operator who has a photo of the code. A matching key then costs 2^30 Argon2id
    evaluations, about 12,000 CPU core-hours or, by a bandwidth estimate, 60 GPU-hours, against
    seconds with SHA-256. Refinement: noble's pure-JS Argon2id runs about 28 times slower on
    Hermes than in a browser (measured below), so iOS and Android use the native Argon2id that
    quick-crypto already installs into WebCrypto, and only browsers run noble.
  - The summary's "A photo of the code is worth nothing" and the ADR's photo sentence now say
    what a photo gives and to whom.
- **F2, the server gets more than one guess per pairing, and misses look like typos.** Fixed as
  proposed. A 13th character, a one-symbol check over GF(32), catches every single substitution
  and every swap of neighbours on the old device before any network call (checked on 3,000 random
  codes with every substitution and swap: 1.2 million and 35,000 cases, all caught; about 1 in 32
  double errors pass). The old device compares a code against the waiting key at most once; after
  a mismatch it refuses that code and asks for a new one on the new device. The new device opens
  at most one offer per code and wipes `dk` and `psk` when that offer fails, before any network
  call. Both get tests.
- **F3, the ADR's reasons for rejecting CPace were wrong.** Agreed. The ADR now states the real
  trade: CPace over a fully random 60-bit code gives the operator 2^-60 per pairing, with no extra
  round trip, but binds nothing to the new device's key, so anyone with the code and a way to the
  old device runs it with no search at all. The commitment costs the operator 30 bits and buys
  resistance to a photo of the code. We keep the commitment.
- **F4, removing the offering device doesn't stop the pairing, and the new device survives the
  renewal.** Fixed as proposed, with one difference. An offer now counts only while the session
  that made it lasts. The review proposed a cascade on `offered_by_session`; a cascade that deletes
  the pairing would free the slot F1 closes, so `find`, `offer` and `wait` join the offering
  session instead, as `KeyStore.listed` already does for device wrappers. The `paired` event names
  both sessions, and "Gerät entfernen" removes the devices a device paired in its last seven days
  (question 5). The event, not the new device's wrapper, holds the link, because a public computer
  pairs without making a wrapper.
- **F5, the operator with a photo can plant.** Named in section 10 and the ADR: with `psk` from the
  photo it seals its own R to the new device's key, and serves that device a fake key chain.
- **F6, the label wasn't bound.** The label is now in the fingerprint's salt and in the offer's
  `info`, so a relabelled pairing fails the old device's check.
- **F7, the code goes into the operator's JavaScript on the web.** Said in the summary and in
  section 10, with a pointer to `encryption.md` section 1, "Code delivery".

What the bounds are now: against the operator alone, 2^-30 per try, two tries for a code typed
once, and each miss burns that code visibly. Against someone with the password and a view of the
code and an honest server, no attack. Against the operator with a photo: a plant, or a swap that
costs 2^30 Argon2id evaluations within about ten minutes.

## 1. The channel

### What the code carries

```text
Pairing code, format 1 (new device)
  psk     = 30 random bits
  seed    = 32 random bytes; (ek, dk) = the X-Wing key pair of seed. dk is the seed itself,
            held in memory only, and dies with the pairing screen
  label   = one of a fixed list (question 3), such as "Chrome auf Windows"
  commit  = first 30 bits of Argon2id(memory 65,536 KiB, 1 pass, parallelism 1, tag 32 bytes,
              password = u32(psk) || lp(ek),
              salt     = "stu.pair.commit.v1" || u8(suite) || text(accountId) || text(label))
  data    = Crockford base32 of psk(30) || commit(30): 12 symbols
  check   = 1 symbol such that the 13 symbols v0..v12, read as a polynomial over GF(32) with
            x^5 + x^2 + 1, vanish at x: sum of v_i * x^(12-i) = 0
            (Horner: h = 0; for each data symbol h = h*x + v; check = h*x)
  text    = data || check, shown "XXXX-XXXX-XXXXX"
  QR      = "STUDIENBUCH-KOPPELN-1:" || text   (37 alphanumeric characters, QR version 2-M)

Offer, format 1 (old device, holding R_g)
  (ss, enc) = X-Wing.Encaps(ek)                                           enc: 1,120 bytes
  info      = "stu.pair.v1" || u8(suite) || text(accountId) || text(pairingId) || u32(g)
              || SHA-256(ek) || text(label)
  k         = HKDF-SHA256(ikm = ss || u32(psk), salt = empty, info, 32)
  ct        = nonce(12) || AES-256-GCM(k, nonce, R_g, aad = info)          ct: 60 bytes
  sig       = Ed25519(AIK_g, "stu.pair.offer.v1" || SHA-256(info) || SHA-256(enc)
              || SHA-256(ct))                                              sig: 64 bytes
  wire      = { format, suite, generation: g, enc, ct, sig }
```

`||`, `u8`, `u32`, `lp` and `text` are `recovery.md` section 7's, and `AIK_g` is generation g's
identity key from its key record. The parser is the Notfallkarte's: lower case, spaces, missing
dashes, O for 0, and I or L for 1 all pass. The alphabet and that leniency move out of
`RecoveryCode.ts` into one shared Crockford module, so the access code, the card and the pairing
code read the same way. The check symbol catches every single substitution, because each position
has its own nonzero weight, and every swap of neighbours, because neighbouring weights differ by
the factor x, which isn't 1. Example: `K7M2-9QXA-P3RT` takes the check symbol `Z`.

Each part has one job:

- **`commit`** keeps anyone else's key out. The server knows `ek` but not `psk`, so it can't
  compute the fingerprint of any key it picks: a swapped key passes the old device's check with
  chance 2^-30. Someone who has the code knows `psk` too, and Argon2id makes their search for a
  matching key cost 2^30 slow hashes. The label is in the salt, so it can't be changed either.
- **`psk`** keeps the server from planting a key. It can seal to `ek` (a public key), but
  without `psk` it can't derive `k`, so a forged offer opens with chance 2^-30.
- **`ss`** keeps R secret in an offer sealed to the new device's own `ek`. Without `dk`, which
  never leaves the new device's memory, nobody can derive `k`, however many values of `psk` they
  try. That's why a 30-bit `psk` is enough there: it is only ever guessed online. An offer sealed
  to a swapped key is another matter: whoever owns that key finds `psk` offline in about 2^29
  tries, so a swap that passes the check means R.
- **`sig`** shows the server that the offer comes from a device holding R, so nobody else can
  take the new device's one opening or write a `paired` event.
- **The check symbol** makes a typo fail on the old device, so a mismatch with the waiting key
  means a different key, never a slip of the finger.

### Argon2id, measured

`CryptoSuite` gains `argon2id`. On iOS and Android it runs the native Argon2id that quick-crypto
1.1.9 installs into WebCrypto (`subtle.deriveBits` with `Argon2id` after a `raw-secret` import,
OpenSSL underneath); quick-crypto defaults to three passes, so the adapter always passes one.
Node 26 has the same, which the server's tests use. No browser has it (Chromium 157 refuses the
name), so the web runs noble's `argon2idAsync`, which yields to the screen while it works. noble
never runs on Hermes: a phone without the native module fails loudly rather than spend seconds. A
fixed vector checks that both give the same bytes.

Measured on 11.12.2026, milliseconds per evaluation, p = 1; every engine gave the same output:

| Engine and host | 16 MiB | 32 MiB | 64 MiB |
| --- | --- | --- | --- |
| Hermes, noble 2.4.0, Pixel 7a emulator (arm64, on m1) | 1,635 | | |
| Hermes, noble 2.4.0, iPhone 16 simulator (m1) | 1,635 | | |
| quick-crypto native, Pixel 7a emulator | 10.4 | 21.5 | 46.1 |
| quick-crypto native, iPhone 16 simulator | 8.0 | 18.3 | 37.8 |
| Chrome 145, noble, Pixel 7a emulator | 59 | 115 | 248 |
| Safari 27, noble, iPhone 16 simulator | 58 | 114 | 222 |
| Chromium 157, noble, dev-hauke (Core Ultra 9 285, load about 20) | 63 | 136 | 291 |
| Node native (OpenSSL), dev-hauke, same load | 10.3 | 31.6 | 81.6 |

The emulator and simulator ran on m1's Apple M1, whose single core scores about twice a mid-range
phone's (Geekbench 6 about 2,300 against 1,100 to 1,400). So on a mid-range phone the app needs
about 80 to 95 ms for 64 MiB, and the web app in that phone's browser about 0.45 to 0.5 s, which
is the slowest path we support and the one the parameters are tuned to. Reaching 0.3 to 0.5 s in
the native app would take 256 to 512 MiB, which the browser path can't afford: noble would need
2 to 4 seconds and that much memory in a tab. Both sides must compute the same function, so the
browser sets the bound. 64 MiB with one pass is above OWASP's minimum (46 MiB, one pass).

What a search for a matching key costs at 64 MiB, inside the ten minutes a code can be checked
(five on the new device's screen by its own clock, then five from its first entry on the old
device):

- **CPU:** about 40 ms per evaluation per core (the M1 simulator's native figure), so 2^30
  evaluations take about 12,000 core-hours: 72,000 cores for ten minutes, or 720 cores for a 1%
  chance.
- **GPU, estimated:** each evaluation moves about three times its 64 MiB through memory, so a card
  with 1 TB/s manages at most about 5,000 a second. 2^30 then take about 60 GPU-hours: 360 GPUs
  for ten minutes, or about 4 GPUs for a 1% chance. Not measured; it's a bandwidth bound.
- **A code typed after its screen closed** gives an attacker who copied it all the time until
  then: about 1.7% per GPU-hour, a third for one GPU over a day.
- **Before (SHA-256):** about 20 minutes on 24 cores, and under a minute with the vanity-key
  trick round 1 describes.

The benchmark files are in `/srv/agent-share/pairing-argon2/` on dev-hauke, and the browser page
at <https://files.schnau.dev/html/studienbuch-roadmap/design/assets/argon2-bench/index.html>.

### How the devices meet

```mermaid
sequenceDiagram
  participant N as New device (signed in, locked)
  participant S as Server
  participant O as Old device (holds R g)
  N->>N: seed, ek, psk, label, commit (Argon2id)
  N->>S: Pairing.open(ek, label): the account's one slot, 5 minutes
  S-->>N: id, expiresAt (or Busy while another session holds the slot)
  N->>N: show QR and "K7M2-9QXA-P3RTZ"
  N->>S: Pairing.wait(id): a stream that ends at expiry
  O->>O: scan or type the code, check symbol; one attempt per code, 5 minutes from first entry
  O->>O: NotebookKeys.reconcile: newest generation, renewal done
  O->>S: Pairing.find()
  S-->>O: id, ek, label
  O->>O: commit matches (Argon2id, once)? Then ask "Chrome auf Windows hinzufügen?"
  O->>O: Face ID or screen lock (native)
  O->>S: Pairing.offer(id, {g, enc, ct, sig}): AIK checked, recovery_event "paired" with both sessions
  S-->>N: the offer, if g is newest, no renewal due, both sessions live
  N->>N: open with dk and psk (once per code); R derives the newest record?
  N->>N: adopt: own device seed, keyring unlocked
  N->>S: Keys.addWrapper(device), bound to its session (#245)
  N->>S: Pairing.close(id)
```

- **The new device opens a pairing and waits.** `Pairing.open` stores `ek` and the label for five
  minutes in the account's one slot, and the old device needs no pairing id in the code.
  `Pairing.wait` is a stream: one `LISTEN` per server process feeds a `PubSub`, as
  `packages/sync/src/server/Events.ts` does for pokes, and each wait takes its own pairing's
  notifications. It first sends an offer that's already there, so a device that reconnects misses
  nothing. It sends an offer only while its generation is the newest, no renewal is due, and both
  sessions last. When a renewal clears an offer the new device hadn't received, it tells the new
  device, which asks for a new code.
- **Only the opener or the clock ends a pairing.** The session that opened it can replace it with
  a new code ("Neuen Code zeigen") or close it; nothing else frees the slot before it expires.
  Another session's `open` gets `Busy` with the time the slot frees. A removal or sign-out of the
  new device leaves a dead pairing that nobody can find and that still holds the slot. A renewal
  clears an offer but keeps the pairing.
- **The old device finds the pairing itself.** `Pairing.find` answers the account's pairing if its
  opener is still signed in and isn't the caller. A code from a classmate's device finds no
  pairing of Lena's account with a matching fingerprint, so her phone can't give her key to
  someone else by mistake. The server enforces the same account on `offer`.
- **The old device checks a code once, and only while it's fresh.** It runs one attempt per code,
  keyed by the parsed code and kept for the app's lifetime, across leaving and reopening the screen:
  a second submission of the same code, at the same moment or later, joins that attempt or is
  refused once it compared. Network retries of `find` are fine until the comparison; afterwards,
  retries of the offer reuse the checked key and pairing id and never call `find` again. The
  attempt ends five minutes after the code's first entry on that device, by its own clock, checked
  before the comparison and again before it seals or retries; after that it refuses the code. A
  mismatch ends the code on that device and asks for a new code on the new device. The attempts
  live in memory, so a restarted app has forgotten them and their start time: a student who types
  the same code again after a restart gives a swapping server one more 2^-30 try, as does typing it
  on a second device. We accept that rather than store codes on the device.
- **The old device catches up first.** It runs `NotebookKeys.reconcile` (#245): it renews R if a
  removal made that due and picks up a newer generation from its own seal. It offers only at the
  newest generation, signed with that generation's AIK, and the server refuses any other (`Stale`).
- **The new device checks what it received, once.** It marks its one opening before it starts,
  opens the offer with `dk` and `psk`, reads `Keys.state` (one consistent read, see section 6),
  and accepts R only if the offer's
  generation is the newest, no renewal is due, and R derives that record's identity and sealing
  keys. A device that already holds a key record, as one behind a renewal does, also requires the
  chain of links from that record to the new one (`recovery.md` section 1). If any of that fails,
  it wipes `dk` and `psk` before its next network call and asks for a new code; a second offer
  for the same code is never opened. On success it takes the path a card unlock takes (`adopt`):
  it draws its own device seed, unlocks its keyring, and `reconcile` sends its device wrapper.
- **Nothing needs cleaning up by hand.** `Pairing.close` deletes the pairing when the new device
  is done or leaves the screen. The expiry sweep that already deletes old `recovery_event` rows
  deletes pairings past their five minutes; until then, an expired pairing counts as absent.

### What the server sees, and what it could do

The server stores one `pairing_session` row per account for at most five minutes: the account,
the session that opened it, `ek` (a one-time public key), the label, and later the offer, which it
can't open, with the session that made it. It learns that the account paired a device at a given
time from a given session, and the device's label, which says what the session's user agent
already says. That is activity metadata of the kind the privacy claim already names.

| The server tries to | It needs | What happens |
| --- | --- | --- |
| read R from an offer sealed to the new device's key | `dk` | impossible: `dk` never leaves the new device's memory |
| swap in its own key and read R | a key whose fingerprint matches `commit` without knowing `psk` | 2^-30 per comparison: one per running app on each old device the code is typed into; a miss shows "Dieser Code passt nicht" and burns the code there; a hit gives R after an offline search for `psk` |
| plant its own R on the new device | `psk` | 2^-30 for the new device's one opening per code; a miss ends the code and the new device asks for a new one |
| both on the same code | | a code typed once on one old device gives two tries, about 2^-29; each retype after an app restart or on another device adds one |
| relabel the new device | to change the label | the old device's check fails: the label is in the fingerprint |
| replay an earlier offer | `dk` and `psk` of that pairing | fails: every pairing has its own `ek`, `psk` and id |
| hand over an older generation | the old device to be behind | the new device refuses any generation but the newest it sees, and a device that holds a record follows the chain from it; hiding the newest from both devices is the rollback `recovery.md` concedes until key transparency |
| decrypt a recorded pairing years later with a quantum computer | to break ML-KEM-768 | X-Wing holds while either half holds |

### What someone else could do with the code

| Who | What they try | What happens |
| --- | --- | --- |
| someone who sees the code, without the password | anything | nothing: every call needs a session of Lena's account |
| someone with the password who sees the code | open their own pairing in its place | `Busy`, even after signing the new device out or removing another device to force a renewal |
| the same, if the slot rule had a bug, or Lena typed the code after its screen closed | grind a key that matches | 2^30 Argon2id evaluations before the old device checks the code; a late-typed code gives them the time until then |
| someone with the password, without the code | post an offer, or open a pairing before Lena's new device | an offer needs the AIK signature, so it's refused; an early pairing makes Lena's new device show "busy" and no code, and changing the password ends it within five minutes |
| someone with the password who finds Lena's unlocked phone | type their laptop's code into it | the phone asks for Face ID or the screen lock first; a browser has no such check (question 2) |
| the operator with a photo of the code | plant its own R | works without a search; whether Lena notices depends on her notebook (section 10) |
| the operator with a photo of the code | swap in its own key | 2^30 Argon2id evaluations within about ten minutes |

### How the student knows it's the right device

The code binds the two devices through the student's eyes: the old device reads the screen in
front of it. Everything else guards against a student being talked into reading someone else's
code.

- **The old device asks**, after the fingerprint matched and before anything leaves:
  > **Chrome auf Windows hinzufügen?**
  > Dieses Gerät bekommt dein ganzes Notizbuch. Tipp nur auf Hinzufügen, wenn es dein Gerät ist
  > und du den Code gerade von seinem Bildschirm abgelesen hast. Studienbuch schickt dir nie einen
  > Code.
  > **[Hinzufügen]** [Abbrechen]
- **The QR code holds no link.** A student scans it only from Profil › Geräte › "Gerät koppeln",
  so a code sent by message doesn't open anything when tapped.
- **The new device shows the account it's signed in to** under the code ("Angemeldet als
  lena@…"), so a student who signed in to the wrong account sees why the code doesn't match.
- **Afterwards it's visible.** The pairing writes a `recovery_event` of kind `paired`, which PR 4
  turns into the banner and the email on the student's other devices. The new device appears in
  Geräte under the name it writes once it holds the key (ADR 0033), with "gekoppelt von iPhone"
  for seven days, and "Gerät entfernen" plus #245's renewal undo it.

### Compared with Signal, WhatsApp and Apple

| | Signal, linking a desktop | WhatsApp, linking a companion | Apple Quick Start | Studienbuch |
| --- | --- | --- | --- | --- |
| Who shows, who reads | new device shows a QR code, the phone scans | the same; or the new device shows an 8-character code and the phone types it | the new iPhone shows an animation, the old one scans; "Authenticate Manually" when the camera can't | new device shows, old device scans or types |
| What the code carries | a one-time address and the new device's whole Curve25519 public key | (not published) | (not published) | 30-bit `psk` and a 30-bit Argon2id fingerprint of an X-Wing key and the device's label, plus a check character |
| What keeps the server out | it never sees the public key, so it can't encrypt to it | (not published) | (not published) | it never sees `psk` or the fingerprint |
| Code lifetime | a new code every 45 s, two valid at once, stops after 6 | (not published) | | 5 minutes on screen, one per account, checked once within 5 minutes of entry |
| Confirmation | on the phone | the phone names the new device and its location, and asks for biometrics if it has them | the old device's passcode, typed on the new one | the old device names the new one and asks for Face ID or the screen lock |
| What moves | identity private keys, the account's master secret, the profile key, a one-time code that registers the device | (not published) | the old device's data and settings | R at the newest generation |

Signal's facts are from `ts/textsecure/Provisioner.preload.ts` and `ProvisioningCipher.node.ts`
in Signal-Desktop (`9ba3cfac`, 10.12.2026); WhatsApp's from its help pages; Apple's from its
setup instructions.

**What we take.** Signal's direction (the device that holds the secret scans the device that
wants it), a one-time key per code, and moving only the root secret while the new device
registers itself. WhatsApp's typed code in the same direction, its naming of the new device in
the question, and its biometric check on the phone.

**What we can't take.** Signal keeps the server out by never showing it the new device's public
key. An X-Wing public key has 1,216 bytes, too large for a QR code a phone reads comfortably
across a desk, so the code carries a fingerprint of the key and a secret instead.

LiveStore and Groundswell have no device pairing or key transfer. LiveStore prints QR codes for
its devtools with `qrcode-generator` (no dependencies), which suits our QR rendering too.

## 2. Which device shows, and which reads

The new device always shows the code; the old device always reads it. One direction keeps one
protocol, and the device that gives the key is the one that looks at the other's screen.

| New device | Old device | How |
| --- | --- | --- |
| browser | phone | the phone scans the browser's QR code |
| phone | phone | scan |
| phone | browser | the browser types the 13 characters shown under the phone's QR code |
| browser | browser | type |
| any, in "Öffentlicher Computer" mode | any | as above; the public computer keeps R in memory and makes no device wrapper (`adopt` already does that) |

## 3. Failure paths

| Case | Old device shows | New device shows | Why it's safe |
| --- | --- | --- | --- |
| **Expired code** (over five minutes, or the new device left the screen) | "Kein Gerät wartet aufs Koppeln. Zeig auf dem neuen Gerät einen neuen Code." | "Der Code ist abgelaufen." [Neuen Code zeigen] | the pairing is gone; a new code is a new `ek`, `psk` and pairing. The new device hides the code five minutes after it made it, by its own clock, or earlier if the server's expiry comes first |
| **A code entered on the old device over five minutes ago** | "Dieser Code ist zu alt. Zeig auf dem neuen Gerät einen neuen Code." | | the old device's own clock bounds how long a server can stall it while it searches |
| **Code from another account** (a classmate's device, or the new device signed in to the wrong account) | "Auf deinem Konto wartet kein Gerät aufs Koppeln. Ist das neue Gerät mit deinem Konto angemeldet?" | keeps waiting, with "Angemeldet als …" under the code | `find` answers only the old device's own account, and `offer` checks it again; nothing was compared, so the code isn't burned |
| **A typo** | "Prüf die Zeichen." | keeps waiting | the check symbol fails on the old device, which sends nothing |
| **The code doesn't match the waiting key** (a double typo that passed the check, or an attack) | "Dieser Code passt nicht zum wartenden Gerät. Zeig auf dem neuen Gerät einen neuen Code." The old device refuses this code from then on | keeps waiting; [Neuen Code zeigen] is always on the screen | one comparison per code and device, so a server that swaps keys gets one try per code and device |
| **Another device of the account is pairing** | | "Auf deinem Konto wartet schon ein anderes Gerät aufs Koppeln. Versuch es nach 14:07 nochmal. Warst du das nicht, ändere dein Passwort." | only the opener or the clock ends a pairing |
| **A photo of the code** | | | someone with the password can't take the slot (section 1); the code dies after five minutes on screen and five from entry; whoever offers must sign with the account's identity key |
| **A code sent by someone else** (phishing) | the question names their device; Face ID or screen lock | | the student has to go to Geräte › Gerät koppeln and approve; afterwards the alert and Geräte show it, and "Gerät entfernen" renews R |
| **The new device is signed out or removed while it waits** | "Kein Gerät wartet aufs Koppeln." | signed out | the pairing can't be found and keeps the slot until it expires |
| **Network drops on the new device while it waits** | | waits on, the stream resumes with backoff | the offer stays in the pairing until it's closed or expires |
| **Network drops on the old device before the offer** | "Zum Koppeln brauchst du Internet." [Nochmal] | waits | the old device sends the same offer again, to the key it already checked; the server takes a repeat from the same session |
| **The answer to the offer is lost** | sends again, the server answers as before | gets the offer | `offer` is idempotent per session |
| **The new device restarts after the offer** | "Gesendet" | a new code | `dk` lived in memory only, so the offer is useless; the restarted device replaces its own pairing |
| **The new device stored R, then lost the network before its wrapper** | | unlocked | `reconcile` sends the wrapper at the next connection (#245) |
| **A second old device answers too** | "Ein anderes Gerät hat schon geantwortet." | unlocked | one offer per pairing while its session lasts |
| **A forged or garbage offer** | | | the server refuses an offer without the generation's AIK signature, so it never reaches the new device |
| **An offer that doesn't open** (an operator's plant attempt) | | "Das hat nicht geklappt. Zeig einen neuen Code." | the new device wipes `dk` and `psk` first, then closes the pairing, and never opens a second offer for that code |
| **The offering device is removed before the new device got the offer** | | keeps waiting until the code expires | an offer counts only while the session that made it lasts; the `paired` event already names the new device, so the removal takes it too |
| **The device being removed pairs another one while the sheet is open** | the sheet refreshes and shows it, ticked | | `Devices.remove` answers `Changed` when the live candidates differ from what the sheet showed |
| **A device was removed meanwhile** (renewal due) | if still on its screen: reconciles, renews, offers again at g+1 with the same code | gets the g+1 offer; or, if the old device had already left, "Dein Notizbuch hat gerade einen neuen Schlüssel bekommen. Zeig einen neuen Code." | `offer` refuses and `wait` holds back an offer while a renewal is due; `rotate` clears the older offer, keeps the pairing and tells the waiting new device. If the new device had already opened the g offer, it finds g+1 newest and asks for a new code |
| **The old device is behind** (renewed elsewhere, couldn't catch up) | "Öffne zuerst dein Notizbuch auf diesem Gerät." | waits | an old device offers only R it can show to be the newest |
| **Renewal between the new device's claim and its wrapper** | | "Dein Notizbuch hat auf einem anderen Gerät einen neuen Schlüssel bekommen" (existing notice), unlock again | `addWrapper` refuses a wrapper of an older generation; the window is one round trip, and only a removal opens it |

## 4. What the new device receives, and #245's generations

The offer carries R and its generation g, nothing more: no device seed, no space keys, no
Notfallkarte, no session. The new device makes everything else itself, on the path a card
unlock takes:

1. It accepts R only if g is the newest generation in `Keys.state`, no renewal is due, and R
   derives that record; a device that holds an older record also follows the chain from it.
2. `adopt` draws its own device seed (except on a public computer) and unlocks the keyring.
3. `reconcile` sends its device wrapper, endorsed by AIK g and with R g sealed to it, bound to its
   session (#245's `created_by_session`).
4. The engine opens the space keys from the key boxes the server already holds, sealed to ASK g.

Why R at g alone is enough: #245 opens every sealed space's next key epoch in the same transaction
as the renewal, with a box sealed to the new generation that carries every older key. So at any
moment, each space's current box is sealed to the newest generation, and a device holding the
newest R reads the whole history from it. Before any renewal that is epoch 0's box under ASK 0.

```mermaid
flowchart LR
  G0["generation 0<br/>notebook epoch 0, box to ASK 0"] -->|"pair: offer carries R 0"| N0["new device: R 0,<br/>wrapper endorsed by AIK 0"]
  G0 -->|"Gerät entfernen, then Keys.rotate"| G1["generation 1<br/>epoch 1, box to ASK 1 with K1 and K0<br/>seals R 1 to every listed wrapper"]
  N0 -.->|"its wrapper is listed, so it gets a seal"| G1
  G1 -->|"Keys.ownSeal"| N1["new device catches up to R 1"]
  G1 -->|"pair later: offer carries R 1"| M1["another device: R 1 reads K1 and K0"]
```

The rules that tie pairing to generations:

- **The offer names its generation in the clear and inside `info`, and AIK g signs it.** The
  server refuses an offer whose generation isn't the newest, whose signature doesn't verify
  against that generation's record, or while a renewal is due (`Stale`), so no R that is about to
  be replaced moves. `wait` holds back a stored offer under the same conditions. The old device
  then reconciles and offers again.
- **A renewal clears the account's pairing offer** in `Keys.rotate`'s transaction, and keeps the
  pairing, so the slot stays with the new device and the old device offers again at the new
  generation.
- **The paired device is an ordinary device from then on.** Its wrapper is bound to its session,
  "Gerät entfernen" revokes it and makes a renewal due, and a renewal seals to it while its
  session lasts (`KeyStore.listed`). That is why removing the device that paired it removes it
  too (question 5): otherwise a thief's laptop paired from a stolen phone outlives the phone's
  removal.
- **A device that is behind can pair to catch up.** A device whose wrapper a renewal dropped
  holds R g and shows "Notizbuch entsperren"; pairing brings it R g+1 along the chain from g, and
  `reconcile` sends its wrapper again under a new id, as #245 does after a card unlock.

## 5. Old clients

The server deploys first, and the app one release back must keep working.

| | What it lacks | What happens |
| --- | --- | --- |
| New device one release back | "Mit einem anderen Gerät" | the old device's "Gerät koppeln" screen says where to look on the new device, and to update the app if it's missing there; the new device unlocks with passkey or card meanwhile |
| Old device one release back | "Gerät koppeln" in Geräte | the new device's code screen says where to look on the old device, and to update the app there if it's missing |
| An app one release back removes a device | `keep` in `Devices.remove` | the server removes only the device it names, as before; the alert and Geräte still show a paired device, which can be removed on its own |
| Either, against the new server | | the `Pairing` group and `pairing_session` are new; `Devices.Device` gains an optional `pairedBy` and `Devices.remove` an optional `keep`, which old apps don't send; `Keys.State` doesn't change; `recovery_event` gains a kind and two columns that no client reads yet, so PR 4 must decode unknown kinds as "other" |
| The new app against a rolled-back server | | the `Pairing` calls fail as unknown, and both screens say "Koppeln geht gerade nicht"; a rolled-back server ignores `keep` and removes only the device, which the app then shows by listing the paired devices still in Geräte; the migration only adds a table and two nullable columns |
| A binary without 3b | the camera | it keeps 3a's typed path; 3b is a store build anyway |
| A binary without quick-crypto's Argon2id or #215's owner check | | none: the app has no over-the-air updates (`updates.enabled: false` until D94's update server, M5.16), so 3a reaches phones only in a store build, which has quick-crypto 1.1.9 (in every build since M0-WP-12, 28.10.) and #215 (on main); the crypto self-test (`CryptoSelfTest.ts`) gains an Argon2id vector all the same |

## 6. Server: table and calls

`pairing_session` in `KeyTables.ts`:

| Column | |
| --- | --- |
| `id` | uuid, primary key |
| `account_id` | unique (the account's one slot), cascades from `auth_user` |
| `opened_by_session` | the session that opened it; no foreign-key action, so the pairing outlives that session and keeps the slot until it expires |
| `ephemeral_key` | `ek`, 1,216 bytes |
| `label` | one of the fixed list of question 3 |
| `expires_at` | open + five minutes, by the database's clock |
| `offer` | `Pairing.Offer` as JSON, null until offered |
| `offered_by_session` | the session that offered; the offer counts only while that session lasts |

"Lasts" means what `KeyStore.listed` already means for device wrappers: an `auth_session` row with
that id whose `expiresAt` is in the future, read in the transaction that relies on it.

`Keys.state` (#245's `KeyStore.state`) reads the records, the wrappers and the renewal flag in one
transaction under the account lock for share, so a rotation can't land between them and make "g
is newest, nothing due" look true after g+1 committed.

`recovery_event` gains `by_session` and `for_session` (nullable text). A `paired` event
(method `pairing`) sets both: the offering session and the opening one. Since only a device
holding R can make an offer, the event means that such a device authorized one; the new device
may still fail before it opens the notebook.

`packages/api/src/Pairing.ts`, handled in `apps/server/src/keys/`:

| Call | By | Checks |
| --- | --- | --- |
| `Pairing.open({ ephemeralKey, label })` → `{ id, expiresAt }` | new | live session; signed in during the last `Keys.freshSignInMinutes` (`NotFresh`); the label is on the list (`Invalid`); if the account has an unexpired pairing that another session opened, whether that session lasts or not: `Busy { until }`; if the caller opened it: replaces it (new id, key, label and expiry, offer cleared); otherwise inserts |
| `Pairing.find()` → `{ id, ephemeralKey, label, expiresAt } \| null` | old | live session; the account's unexpired pairing whose opener lasts and isn't the caller, without an offer that counts |
| `Pairing.offer({ id, offer })` | old | live session of the same account, not the opener; unexpired and its opener lasts (`Expired`); no offer that counts from another session (`Taken`; the same session's repeat succeeds); `offer.generation` is the newest and no renewal is due (`Stale`); `sig` verifies under that generation's AIK over `info` rebuilt from the account, the pairing id, the generation, the stored key and label (`Invalid`); lengths and format; writes the offer, `offered_by_session` and the `paired` event, and notifies, in one transaction |
| `Pairing.wait({ id })` → stream of `Offer \| Withdrawn` | new | the caller opened it; sends the offer once one counts and, in the same read, its generation is the newest, no renewal is due and both sessions last, also one that came first; sends `Withdrawn` when a renewal cleared an offer it hadn't sent; ends at expiry or when the row goes |
| `Pairing.close({ id })` | new | the caller opened it; deletes it |
| `Keys.rotate` (changed) | | clears the account's pairing offer in its transaction, keeps the pairing, and notifies its wait |
| `Devices.list` (changed) | | each device gains `pairedBy`: the session that paired it and when, from `paired` events of the last seven days |
| `Devices.remove({ id, shown?, keep? })` (changed) | | as today, and when `shown` is present: in the same transaction under the exclusive account lock, follows the account's `paired` events of the last seven days from `id`, through sessions that have ended, to the live sessions they reach, without the caller's own; if one of those isn't in `shown`, answers `Changed { candidates }` and ends nothing; otherwise ends `id` and the candidates not in `keep`, with one renewal due for all of them |

`offer` takes the account lock and the newest key for share, as `addWrapper` does, so it queues
behind `Keys.rotate` and `Devices.remove`, which hold the lock exclusively. Better Auth's own
session deletions don't take that lock, so the removal relies on the `paired` event, which exists
from the moment of the offer, not on ordering. No call needs a daily limit: nothing can be guessed
offline, and an offer needs a device that holds R. `fetchSeals`'s limit counts only
`sealsFetched` events, so pairing doesn't use it up.

## 7. App

- **New device.** "Notizbuch entsperren" gains a third row, "Mit einem anderen Gerät" (the copy
  `recovery.md` planned). Its screen holds the QR code, the 13 characters, "Angemeldet als …",
  one line on where to look on the other device, and "Neuen Code zeigen". One scoped effect
  computes the code, opens the pairing, waits, opens the first offer and adopts the key; leaving
  the screen closes the scope, which closes the pairing. When five minutes pass it shows "Der
  Code ist abgelaufen" and "Neuen Code zeigen", which asks for "Kurz bestätigen" first if the
  sign-in is older than ten minutes. `Busy` shows the time the slot frees.
- **Old device.** Geräte gains "Gerät koppeln". Its screen has the field `XXXX-XXXX-XXXXX`
  everywhere and the scanner on iOS and Android (3b), then the question with the device's label,
  the owner check (native, from 3a on; nothing is sent without it passing), a check that the
  attempt's five minutes haven't run out, and "Gesendet. Das neue Gerät öffnet jetzt dein
  Notizbuch." Geräte lists the new device by its name once it has written it, with "gekoppelt von
  …" for seven days.
- **Gerät entfernen.** The sheet lists the devices the device being removed paired in its last
  seven days, and the devices those paired, ticked (question 5); the device in hand is never on
  it. One `Devices.remove` sends what the sheet showed (`shown`) and what the student unticked
  (`keep`). On `Changed` the sheet refreshes with the new device ticked; otherwise the server
  removes them in one step, and the renewal that follows runs once and seals to none of them.
- **Where the code lives.**
  - `packages/e2ee/src/pairing/Pairing.ts`: the code, the check symbol, the fingerprint, sealing,
    signing and opening the offer; `wire/Pairing.ts`; `format/Base32.ts` (Crockford, shared with
    `RecoveryCode.ts`); `argon2id` in `suite/Primitives.ts`, native through WebCrypto where the
    platform has it and noble's `argon2idAsync` in browsers.
  - `packages/api/src/Pairing.ts`, and `pairedBy` and `keep` in `Devices.ts`.
  - `apps/server/src/keys/PairingStore.ts` and the table in `KeyTables.ts`, the handlers beside
    `KeyCalls.ts`, the `LISTEN` that wakes waits, and `pairedBy` and `keep` in
    `account/SignedInDevices.ts`.
  - `apps/app/src/features/keys/Pairing.ts` and `PairingState.ts` (effects and atoms),
    `ShowCodeScreen.tsx` and `PairDeviceScreen.tsx`, routes in `app/(keys)/`, the owner check
    through #215's module, and the removal sheet of #229.
  - `packages/ui/src/QrCode.tsx`: a QR matrix from `qrcode-generator`, drawn with
    `react-native-svg`. Domain-free, so the Notfallkarte's QR code can use it later.
  - 3b: `apps/app/src/infra/camera/` (`CodeScanner.tsx` with `expo-camera`'s `CameraView`,
    `CodeScanner.web.tsx` without one).

## 8. Tests

Each guards behavior someone relies on, at the lowest layer that fails without it.

- **`packages/e2ee` vectors and failures.** A fixed vector for the code, the check symbol, the
  fingerprint, the offer and its signature through the `CryptoSuite` test layer. An Argon2id
  vector that both the WebCrypto and the noble implementation must give (RFC 9106's Argon2id
  vector and ours), with one pass set explicitly. The check symbol catches every single
  substitution and every neighbour swap of one code (13 × 31 and 12 cases). The parser's
  leniency. An offer opens only with the right `dk`, `psk`, account, pairing id, generation and
  label; an offer sealed without `psk` fails, as `recovery.md` section 8 asks; a swapped `ek` and a
  changed label fail the fingerprint.
- **Server (PostgreSQL).** `open` by the opener replaces; `open` by another session answers
  `Busy`, also after the opener's session ended and after a `rotate`, until the expiry; `open`
  refuses a label off the list; `find` ignores a pairing whose opener ended; `offer` refuses
  another account, an expired pairing, a second session's offer while the first one counts, an
  older generation, a due renewal and a signature that doesn't verify, and writes its event with
  both sessions in the same transaction; an offer whose session ended is neither found as taken
  nor sent by `wait`, and `wait` holds back an offer while a renewal is due; `rotate` clears the
  offer and keeps the pairing; `wait` sends an offer that came first and one that comes later,
  driven by a `Deferred`, and ends at expiry on the `TestClock`; `Devices.list` answers
  `pairedBy` for seven days; `Devices.remove` with `shown` follows a chain of three pairings,
  also through a signed-out middle device, answers `Changed` for a device paired after the sheet
  was read, never ends the caller's session, spares the kept ones and makes one renewal due;
  `Keys.state` gives a consistent answer when a rotation commits during it; `rotate` makes `wait`
  send `Withdrawn`.
- **App (`NotebookKeys` with `KeyServerTesting`).** Pairing adopts R at the newest generation;
  an offer one generation behind, or a state with a renewal due, leaves the device locked and
  asks for a new code; a second offer after a failed one is never opened, and `dk` and `psk` are
  gone before the next call; a device that holds a record refuses a key whose chain doesn't link
  from it; a typo makes no call; the same code submitted twice at once compares once; a code
  entered over five minutes ago is refused, also when the five minutes run out during the
  question; the new device hides its code after five minutes even when the server's expiry is
  later; a second `find` with a compared code never happens,
  and an offer retry reuses the checked key; a public computer adopts without a seed; a device
  behind a renewal pairs and sends its wrapper again.
- **Mutation checks.** Dropping `psk` from `k` fails the forged-offer test; skipping the
  fingerprint fails the swapped-key test; dropping the label from the salt fails the relabel
  test; skipping the signature check fails the garbage-offer test; letting a removal or `rotate`
  free the slot fails the `Busy` test; offering while a renewal is due fails the server test.
- **E2E scenario `pair-a-new-device`.** Device A holds the notebook with an entry; device B signs
  in, chooses "Mit einem anderen Gerät"; A types B's code in Geräte › Gerät koppeln and taps
  Hinzufügen; B shows the entry, and A's Geräte lists B by name. Then A removes B, and B wipes
  (the reverse state). It runs in one browser with `?device=a` and `?device=b` and needs no
  camera. Demo personas get R at sign-in and never see "Notizbuch entsperren", so the scenario,
  and Hauke on a preview, use an account made with an access code, as `remove-a-lost-device` does.
- **3b.** The scanner hands the same string to the same parser, so its test is a device check on
  a real iPhone and Android phone: simulators have no camera.

## 9. PR split

1. **3a, `m3/pairing`: Gerät koppeln by code.** Everything above except the camera: e2ee module
   and vectors, `argon2id` in the suite, the shared Crockford module, the `Pairing` group,
   `pairing_session` and its migration with `recovery_event`'s two columns, `PairingStore`,
   `rotate` clearing offers, the expiry sweep deleting pairings, the event, `pairedBy`, `keep`
   and the removal sheet's list, both screens with the QR code shown and typed, the owner check
   through #215's module, `QrCode`, the scenario and its E2E test, the atlas, this ADR, and
   `recovery.md`'s and `encryption.md`'s pairing text, and `Keys.state`'s one-transaction read.
   JS only, but a store release: the app has no over-the-air updates until M5.16 (D94), so phones
   get it with the next store build and the web at deploy. Stacked on #245 (it needs
   `key_renewal`, the wrapper binding and `rotate`), with #215 from main. Effort xhigh, review
   budget 5 (encryption).
2. **3b, `m3/pairing-scan`: scan with the camera.** `expo-camera` and its config plugin with the
   permission text ("Studienbuch liest mit der Kamera den Code zum Koppeln. Kein Bild verlässt
   dein Gerät."), the scanner adapter. A store build. Before it starts, Hauke's answer to question
   1 decides what the QR code carries. Before merging, ask the legal thread whether the privacy
   notice needs a camera line; M4's photos will need one anyway.
3. **PR 4 (alerts and mail, D65)** shows `paired` events with the device and method.

Follow-ups this enables but doesn't build: the Notfallkarte's QR code on the PDF and "QR-Code
scannen" in "Notfallkarte eingeben" (`recovery.md` planned both), which reuse `QrCode` and the
scanner.

## 10. What this leaves out

- **A server that attacks actively** gets one 2^-30 try per comparison on an old device and one
  per opening on the new device, two for a code typed once, one more for each retype after an app
  restart or on another device, and can still withhold the newest
  generation from both devices (rollback), as `recovery.md` concedes. Key transparency remains
  the fix.
- **The server with a photo of the code** can plant its own R and key chain on the new device
  without any search: the new device's only anchor is `psk`, and its newest-record check reads
  `Keys.state`, which that server answers. A device that already held a key record refuses a
  chain that doesn't link from it, but a first device has nothing to check against. Whether the
  student notices depends on her notebook: with real entries the new device can't read them and
  shows a broken notebook, unless the operator also withholds them and serves a consistent empty
  one, which it can. So detection isn't guaranteed: an unreadable or missing entry may give the
  plant away, and otherwise what she writes there goes to the operator. Swapping the key instead, which gives the operator the real R, costs 2^30
  Argon2id evaluations inside about ten minutes (section 1). Both need the operator and a camera
  in the room.
- **A code typed after its screen closed** gives someone who copied it the whole time until then
  to search for a matching key, about 1.7% per GPU-hour. The new device takes a code off its
  screen after five minutes by its own clock, and the old device's question tells the student to
  type only what's on the new device's screen.
- **Whoever ships the app's code can take R.** On the web the code is typed into JavaScript the
  operator serves, and a store build, or later an over-the-air update (D94), does the same for the
  native app. That is
  `encryption.md` section 1's code-delivery limit, which holds for every unlock.
- **Someone with the password can block pairing** by opening a pairing first, five minutes at a
  time. Lena's new device says so and suggests changing the password, which ends their session.
- **The removal's list of paired devices** comes from the server, so it helps only while the
  server is honest (ADR 0026's caveat), and it loses a paired device that signed in again, whose
  new session the server can't link to the pairing. A device the removed one paired that is the
  student's own device in hand is never removed by it. That is ADR 0036's limit for anyone who holds
  R and a login: they can come back on a fresh session before the renewal. The `paired` alert
  and Geräte still show the device.
- **A student who approves someone else's device** after the question, the owner check and the
  label gives that device the notebook until they remove it. The alert shows it; nothing can
  take back what that device already read.
- **No pairing offline.** Both devices need the server, as every unlock does. The screens say
  so.
- **No pairing for demo personas**, whose sign-in already hands R to the device (ADR 0027).

## 11. Changes to other documents (in 3a)

| Document | Change |
| --- | --- |
| `recovery.md` "Pairing (M3)" and section 7 | the 13-character code replaces the 56-byte QR payload; the calls become `open`, `find`, `offer`, `wait`, `close`; `pairing_session` gains `label` and `offered_by_session`; the offer gains `sig`; `recovery_event` gains `by_session` and `for_session`; "Gerät entfernen" removes paired devices beside the wrappers the lost device created |
| `recovery.md` "Screens and their copy" | the old device's question names the label and says "gerade von seinem Bildschirm abgelesen" |
| `encryption.md` section 8 | pairing: the new device shows a code the old device scans or types; point to this design's ADR |
| ADR 0033 | a device's pairing link and the label list, as an amendment in the new ADR rather than an edit |
| atlas | pairing moves from planned to built: `packages/e2ee` pairing, the `Pairing` API, `PairingStore`, the two screens |
| `domain.md` glossary, AGENTS.md | "Gerät koppeln" exists already; no change |

## Sources

- Review rounds: `agent-notes/rewrite/reviews/pairing-design-r1.md` (Opus 5.5),
  `pairing-design-r2.md` and `pairing-design-r2-check.md` (GPT 6.2 Sol).
- `apps/app/app.config.ts` on main: `updates: { enabled: false }` until D94's update server.
- Argon2id measurements: `/srv/agent-share/pairing-argon2/measurements.md` on dev-hauke, with the
  Hermes entry (`argon2-bench.js`) that ran inside the a11y-alerts release builds on the pool's
  Pixel 7a emulator and iPhone 16 simulator, and the browser page above. The check symbol's
  properties: `check_symbol.py` in the same folder.
- `react-native-quick-crypto` 1.1.9: `src/argon2.ts`, `src/subtle.ts` (Argon2id in
  `deriveBits`) and `cpp/argon2/HybridArgon2.cpp`.
- Better Auth 1.7.14: `dist/api/routes/session.mjs` (`/revoke-session`, `/revoke-sessions`,
  `/revoke-other-sessions`), `sign-out.mjs`, and Studienbuch's `disabledPaths` in
  `apps/server/src/auth/Auth.ts`, which leaves those enabled.
- Signal-Desktop at `9ba3cfacff19` (sparse clone in `~/context/signalapp-Signal-Desktop`):
  `ts/textsecure/Provisioner.preload.ts` (QR URL with address and public key, 45 s rotation, two
  open sockets, six rotations), `ts/textsecure/ProvisioningCipher.node.ts` and
  `protos/DeviceMessages.proto` (what the provisioning message carries).
- WhatsApp help: [How to link a device with phone number](https://faq.whatsapp.com/1324084875126592/?cms_platform=web)
  and [for WhatsApp Business](https://faq.whatsapp.com/777829757305409).
- Apple: "Authenticate Manually" in Quick Start, quoted in
  [Apple Community thread 253726091](https://discussions.apple.com/thread/253726091).
- LiveStore at `b7e3d4a`: `packages/@livestore/utils/src/qr.ts`.
- Expo at `e9871f12a6`: `packages/expo-camera/src/web/useWebBarcodeScanner.ts` and
  `package.json` (`barcode-detector` on the web, `expo-camera` 58.0.12).
- Studienbuch at `m3/key-renewal` 1db2df9b: `packages/e2ee/src/recovery/Wrapper.ts`,
  `packages/api/src/Keys.ts`, `apps/server/src/keys/KeyTables.ts` and `KeyStore.ts` (`listed`,
  `addWrapper`, `rotate`), `apps/server/src/account/SignedInDevices.ts`,
  `apps/app/src/features/keys/NotebookKeys.ts`, ADR 0033 and ADR 0036; #215's app lock on main
  (954ffaf2).
