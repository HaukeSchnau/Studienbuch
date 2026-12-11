# Gerät koppeln: design (M3.keys PR 3)

Draft of 11.12.2026 for Hauke. It designs "Gerät koppeln": a student whose notebook is open on one
device opens it on a new one by reading a code off the new device's screen, without the
Notfallkarte or a passkey. It builds on #229 (Geräte, "Gerät entfernen", ADR 0033) and #245
(renewing R after a removal, ADR 0036), read at `m3/key-renewal` 1db2df9b. The key model is
`recovery.md` (ADR 0026); `encryption.md` section 8 and `recovery.md` "Pairing (M3)" sketched the
channel, and this document replaces that sketch where the two differ. The HTML page beside this
file (`m3-keys-pairing.html`) shows the flow, the screens and the questions. The ADR draft is
`m3-keys-pairing-adr.md`; it takes the next free number when 3a merges (0037 today: three
branches use 0033, and 0034 to 0036 are taken).

## The design on one page

- **The new device shows a code, and a device that holds the key reads it.** Phones scan it;
  a browser types it. The QR code and the text under it carry the same 12 characters,
  `K7M2-9QXA-P3RT`, so a browser without a camera pairs on either side.
- **The code never reaches the server.** It holds 30 random bits (`psk`) and a 30-bit fingerprint
  of the new device's one-time X-Wing key. The old device checks the fingerprint, seals R to that
  key with `psk` mixed in, and the server relays the result.
- **The server learns no key and can't plant one.** Each attack it could try is one guess per
  pairing, about one in a billion, and a failed guess ends the pairing visibly. A captured
  transcript is safe against a later quantum computer, because X-Wing's ML-KEM half protects it.
- **A photo of the code is worth nothing.** The code on a screen can bring a key to that screen,
  never take one away, and it dies after five minutes or one use.
- **The student confirms on the old device:** "Chrome auf Windows hinzufügen?" The new device
  needs a sign-in from the last ten minutes, which a new device always has, and the old device
  asks for its owner's Face ID or screen lock where it has one, as WhatsApp does.
- **The new device receives R at the newest generation and nothing more.** It then makes its own
  device wrapper, exactly as after a Notfallkarte unlock. #245 keeps every space's current key box
  sealed to the newest generation, so R alone opens the whole history.
- **Two PRs.** 3a pairs by code with the QR shown and typed (JS only, so it reaches every
  installed app over the air). 3b adds the camera (a native module, so a store build).

## Questions for Hauke

Each is built as recommended unless he says otherwise.

1. **One short code for scanning and typing.** The QR code holds the same 12 characters a person
   can type. The cost: the server's best attack is one guess per pairing at about one in a billion
   (2^-30), instead of the 2^-128 that `recovery.md`'s 56-byte QR code gave. Everything else stays
   the same, including the protection against a later quantum computer. The alternative is a long
   QR code only, plus a reverse direction (the old browser shows a code, the new phone scans) for
   an old device without a camera; two directions mean two protocols and a weaker confirmation
   in one of them, and two browsers without cameras still couldn't pair.
   **Recommendation: one 12-character code.** Bluetooth pairing works at one in a million per
   attempt, and WhatsApp's typed linking code is 8 characters.
2. **Who proves what before the key moves.** The new device must have signed in during the last
   ten minutes (`Pairing.open`). The old device asks for Face ID, a fingerprint or the screen lock
   before "Hinzufügen" sends the key, with the module of the app lock (#215); a browser has no
   such check. Alternatives: a fresh sign-in on the old device ("Kurz bestätigen"), as "Gerät
   entfernen" needs; or no check beyond being unlocked. A fresh sign-in on the old device adds
   nothing here: whoever signs in the new device already proved the same credential.
   **Recommendation: fresh sign-in on the new device, owner check on the old one.**
3. **The question on the old device names the new device** by what it says about itself
   ("Chrome auf Windows hinzufügen?"). The new device sends that label with `Pairing.open`; the
   server keeps it five minutes. ADR 0033 keeps device names out of the server, but Better Auth
   already stores the user agent with every session, so the label tells the server nothing new.
   It proves nothing against a modified app, but it stops the likely phishing case: someone who
   knows Lena's password sends her a code from their laptop, and her phone asks about a Windows
   laptop while she holds her iPad. WhatsApp shows the name and place of the device it links.
   **Recommendation: name it.** The alternative is "Neues Gerät hinzufügen?" with no name.
4. **The web types, and only phones scan, in v1.** `expo-camera` scans on the web too, through
   the `barcode-detector` polyfill built on a WebAssembly ZXing reader, plus a camera permission
   prompt in the browser. Typing 12 characters on a laptop is quicker than holding a phone up to
   its webcam. **Recommendation: no camera on the web for now.** It's a small follow-up if
   students ask.

## 1. The channel

### What the code carries

```text
Pairing code, format 1 (new device)
  psk     = 30 random bits
  seed    = 32 random bytes; (ek, dk) = the X-Wing key pair of seed. dk is the seed itself,
            held in memory only, and dies with the pairing screen
  commit  = first 30 bits of SHA-256("stu.pair.commit.v1" || u8(suite) || text(accountId)
            || lp(ek) || u32(psk))
  text    = Crockford base32 of psk(30) || commit(30): 12 characters, "XXXX-XXXX-XXXX"
  QR      = "STUDIENBUCH-KOPPELN-1:" || text      (alphanumeric, fits QR version 2-M)

Offer, format 1 (old device, holding R_g)
  (ss, enc) = X-Wing.Encaps(ek)                                           enc: 1,120 bytes
  info      = "stu.pair.v1" || u8(suite) || text(accountId) || text(pairingId) || u32(g)
              || SHA-256(ek)
  k         = HKDF-SHA256(ikm = ss || u32(psk), salt = empty, info, 32)
  ct        = nonce(12) || AES-256-GCM(k, nonce, R_g, aad = info)          ct: 60 bytes
  wire      = { format, suite, generation: g, enc, ct }
```

`||`, `u8`, `u32`, `lp` and `text` are `recovery.md` section 7's. The parser is the
Notfallkarte's: lower case, spaces, missing dashes, O for 0, and I or L for 1 all pass. The
alphabet and that leniency move out of `RecoveryCode.ts` into one shared Crockford module, so
the access code, the card and the pairing code read the same way. There is no check character:
a typo can't reach the server (see "A typo" below), so it only costs a second try.

Each part of the code has one job:

- **`commit`** keeps the server from swapping in its own key. The server knows `ek` but not
  `psk`, so it can't compute the fingerprint of any key it picks. A swapped key passes the old
  device's check with chance 2^-30.
- **`psk`** keeps the server from planting a key. It can seal to `ek` (a public key), but
  without `psk` it can't derive `k`, so a forged offer opens with chance 2^-30.
- **`ss`** keeps R secret. Without `dk`, which never leaves the new device's memory, nobody can
  derive `k`, however many values of `psk` they try. That's why a 30-bit `psk` is enough: it is
  only ever guessed online, once per pairing.

### How the devices meet

```mermaid
sequenceDiagram
  participant N as New device (signed in, locked)
  participant S as Server
  participant O as Old device (holds R g)
  N->>N: seed, ek, psk, commit
  N->>S: Pairing.open(ek, label): one session per account, 5 minutes
  N->>N: show QR and "K7M2-9QXA-P3RT"
  N->>S: Pairing.wait(id): a stream that ends at expiry
  O->>O: scan or type the code, parse it
  O->>O: NotebookKeys.reconcile: newest generation, renewal done
  O->>S: Pairing.find()
  S-->>O: id, ek, label
  O->>O: commit matches? Then ask "Chrome auf Windows hinzufügen?"
  O->>O: Face ID or screen lock (native)
  O->>S: Pairing.offer(id, {g, enc, ct}): recovery_event "paired"
  S-->>N: the offer
  N->>N: open with dk and psk; R derives the newest record?
  N->>N: adopt: own device seed, keyring unlocked
  N->>S: Keys.addWrapper(device), bound to its session (#245)
  N->>S: Pairing.close(id)
```

- **The new device opens a session and waits.** `Pairing.open` stores `ek` and the label for
  five minutes and replaces any open session of the account, so there's never more than one, and
  the old device needs no session id in the code. `Pairing.wait` is a stream: one `LISTEN` per
  server process feeds a `PubSub`, as `packages/sync/src/server/Events.ts` does for pokes, and each
  wait takes its own session's notifications. It first sends an offer that's already there, so a
  device that reconnects misses nothing.
- **The old device finds the session itself.** `Pairing.find` answers the account's one open
  session that another session opened. A code from a classmate's device finds no session of
  Lena's account with a matching fingerprint, so her phone can't give her key to someone else by
  mistake. The server enforces the same account on `offer`.
- **The old device catches up first.** It runs `NotebookKeys.reconcile` (#245): it renews R if a
  removal made that due and picks up a newer generation from its own seal. It offers only at the
  newest generation, and the server refuses any other (`Stale`).
- **The new device checks what it received.** It opens the offer with `dk` and `psk`, reads
  `Keys.state`, and accepts R only if the offer's generation is the newest and R derives that
  record's identity and sealing keys. Then it takes the path a card unlock takes (`adopt`):
  it draws its own device seed, unlocks its keyring, and `reconcile` sends its device wrapper.
- **Nothing needs cleaning up by hand.** `Pairing.close` deletes the session when the new device
  is done or leaves the screen. The expiry sweep that already deletes old `recovery_event` rows
  deletes sessions past their five minutes. Removing a session's device deletes its pairing
  session with it, and `Keys.rotate` deletes the account's open sessions, since an offer under
  the old generation is worthless.

### What the server sees, and what it could do

The server stores one `pairing_session` row per account for at most five minutes: the account,
the session that opened it, `ek` (a one-time public key), the label, and later the offer, which it
can't open. It learns that the account paired a device at a given time from a given session.
That is activity metadata of the kind the privacy claim already names.

| The server tries to | It needs | What happens |
| --- | --- | --- |
| read R from a relayed offer | `dk` | impossible: `dk` never leaves the new device's memory |
| swap in its own key and read R | a key whose fingerprint matches `commit` without knowing `psk` | 2^-30 per try; a miss shows "Dieser Code passt nicht" on the old device |
| plant its own R on the new device | `psk` | 2^-30 per try; a miss ends the pairing and the new device shows a new code |
| replay an earlier offer | `dk` and `psk` of that session | fails: every session has its own `ek`, `psk` and id |
| hand over an older generation | the old device to be behind | the new device refuses any generation but the newest it sees; hiding the newest from both devices is the rollback `recovery.md` concedes until key transparency |
| decrypt a recorded pairing years later with a quantum computer | to break ML-KEM-768 | X-Wing holds while either half holds |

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
  Geräte under the name it writes once it holds the key (ADR 0033), and "Gerät entfernen" plus
  #245's renewal undo it.

### Compared with Signal, WhatsApp and Apple

| | Signal, linking a desktop | WhatsApp, linking a companion | Apple Quick Start | Studienbuch |
| --- | --- | --- | --- | --- |
| Who shows, who reads | new device shows a QR code, the phone scans | the same; or the new device shows an 8-character code and the phone types it | the new iPhone shows an animation, the old one scans; "Authenticate Manually" when the camera can't | new device shows, old device scans or types |
| What the code carries | a one-time address and the new device's whole Curve25519 public key | (not published) | (not published) | 30-bit `psk` and a 30-bit fingerprint of an X-Wing key |
| What keeps the server out | it never sees the public key, so it can't encrypt to it | (not published) | (not published) | it never sees `psk` or the fingerprint |
| Code lifetime | a new code every 45 s, two valid at once, stops after 6 | (not published) | | 5 minutes, one use, one per account |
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
| phone | browser | the browser types the 12 characters shown under the phone's QR code |
| browser | browser | type |
| any, in "Öffentlicher Computer" mode | any | as above; the public computer keeps R in memory and makes no device wrapper (`adopt` already does that) |

## 3. Failure paths

| Case | Old device shows | New device shows | Why it's safe |
| --- | --- | --- | --- |
| **Expired code** (over five minutes, or the new device left the screen) | "Kein offener Code. Zeig auf dem neuen Gerät einen neuen Code." | "Der Code ist abgelaufen." [Neuen Code zeigen] | the session is gone; a new code is a new `ek`, `psk` and session |
| **Code from another account** (a classmate's device, or the new device signed in to the wrong account) | "Dieser Code passt nicht zu deinem Konto. Ist das neue Gerät mit deinem Konto angemeldet?" | keeps waiting, with "Angemeldet als …" under the code | `find` answers only the old device's own account, and `offer` checks it again |
| **A typo** | the same mismatch, plus "Prüf die Zeichen" | keeps waiting | a mismatch sends nothing; the student types again |
| **A photo of the code** | | | it can only bring a key to the new device; it dies after five minutes or one use; whoever offers must hold R of the same account |
| **A code sent by someone else** (phishing) | the question names their device; Face ID or screen lock | | the student has to go to Geräte › Gerät koppeln and approve; afterwards the alert and Geräte show it, and "Gerät entfernen" renews R |
| **Network drops on the new device while it waits** | | waits on, the stream resumes with backoff | the offer stays in the session row until it's closed or expires |
| **Network drops on the old device before the offer** | "Zum Koppeln brauchst du Internet." [Nochmal] | waits | the old device sends the same offer again; the server takes a repeat from the same session |
| **The answer to the offer is lost** | sends again, the server answers as before | gets the offer | `offer` is idempotent per session |
| **The new device restarts after the offer** | "Gesendet" | a new code | `dk` lived in memory only, so the offer is useless; the old one expires |
| **The new device stored R, then lost the network before its wrapper** | | unlocked | `reconcile` sends the wrapper at the next connection (#245) |
| **A second old device answers too** | "Ein anderes Gerät hat schon geantwortet." | unlocked | one offer per session |
| **A forged offer** (server) | | "Das hat nicht geklappt. Hier ist ein neuer Code." | the offer doesn't open, the new device closes the session and starts a new one |
| **A device was removed meanwhile** (renewal due) | reconciles, renews, offers at g+1 | | `offer` refuses while a renewal is due; `rotate` deletes open sessions |
| **The old device is behind** (renewed elsewhere, couldn't catch up) | "Öffne zuerst dein Notizbuch auf diesem Gerät." | waits | an old device offers only R it can show to be the newest |
| **Renewal between the new device's claim and its wrapper** | | "Dein Notizbuch hat auf einem anderen Gerät einen neuen Schlüssel bekommen" (existing notice), unlock again | `addWrapper` refuses a wrapper of an older generation; the window is one round trip, and only a removal opens it |

## 4. What the new device receives, and #245's generations

The offer carries R and its generation g, nothing more: no device seed, no space keys, no
Notfallkarte, no session. The new device makes everything else itself, on the path a card
unlock takes:

1. It accepts R only if g is the newest generation in `Keys.state` and R derives that record.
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

- **The offer names its generation in the clear and inside `info`.** The server refuses an offer
  whose generation isn't the newest, or while a renewal is due (`Stale`), so no R that is about to
  be replaced moves. The old device then reconciles and offers again.
- **A renewal deletes the account's open pairing sessions** in `Keys.rotate`'s transaction. A
  pairing under way restarts with a new code.
- **The paired device is an ordinary device from then on.** Its wrapper is bound to its session,
  "Gerät entfernen" revokes it and makes a renewal due, and a renewal seals to it.
- **A device that is behind can pair to catch up.** A device whose wrapper a renewal dropped
  holds R g and shows "Notizbuch entsperren"; pairing brings it R g+1, and `reconcile` sends its
  wrapper again under a new id, as #245 does after a card unlock.

## 5. Old clients

The server deploys first, and the app one release back must keep working.

| | What it lacks | What happens |
| --- | --- | --- |
| New device one release back | "Mit einem anderen Gerät" | the old device's "Gerät koppeln" screen says where to look on the new device, and to update the app if it's missing there; the new device unlocks with passkey or card meanwhile |
| Old device one release back | "Gerät koppeln" in Geräte | the new device's code screen says where to look on the old device, and to update the app there if it's missing |
| Either, against the new server | | the `Pairing` group and `pairing_session` are new; `Keys.State` doesn't change; `recovery_event` gains a kind that no client reads yet, so PR 4 must decode unknown kinds as "other" |
| The new app against a rolled-back server | | the `Pairing` calls fail as unknown, and both screens say "Koppeln geht gerade nicht"; the migration only adds a table |
| A binary without 3b | the camera | the app fingerprint changes with `expo-camera`, so 3b's JS reaches only new binaries; older ones keep 3a's typed path |

## 6. Server: table and calls

`pairing_session` in `KeyTables.ts`:

| Column | |
| --- | --- |
| `id` | uuid, primary key |
| `account_id` | unique (one open session per account), cascades from `auth_user` |
| `opened_by_session` | cascades from `auth_session`, so removing the device ends its pairing |
| `ephemeral_key` | `ek`, 1,216 bytes |
| `label` | what the new device calls itself, at most 60 characters (question 3) |
| `expires_at` | open + five minutes, by the database's clock |
| `offer` | `Pairing.Offer` as JSON, null until offered |
| `offered_by_session` | |

`packages/api/src/Pairing.ts`, handled in `apps/server/src/keys/`:

| Call | By | Checks |
| --- | --- | --- |
| `Pairing.open({ ephemeralKey, label })` → `{ id, expiresAt }` | new | live session; signed in during the last `Keys.freshSignInMinutes` (`NotFresh`); replaces the account's open session |
| `Pairing.find()` → `{ id, ephemeralKey, label, expiresAt } \| null` | old | live session; the account's unexpired, unoffered session that another session opened |
| `Pairing.offer({ id, offer })` | old | live session of the same account, not the opener; unexpired (`Expired`); not offered by another session (`Taken`; the same session's repeat succeeds); `offer.generation` is the newest and no renewal is due (`Stale`); lengths and format; writes `recovery_event` (`paired`, method `pairing`) and notifies, in one transaction |
| `Pairing.wait({ id })` → stream of `Offer` | new | the caller opened it; sends the offer once it exists, also one that came first; ends at expiry or when the row goes |
| `Pairing.close({ id })` | new | the caller opened it; deletes it |

`offer` takes the account lock and the newest key for share, as `addWrapper` does, so it queues
behind `Keys.rotate`, which holds them exclusively. No call needs a daily limit: nothing can be
guessed offline, and an offer needs a device that holds R. `fetchSeals`'s limit counts only
`sealsFetched` events, so pairing doesn't use it up.

## 7. App

- **New device.** "Notizbuch entsperren" gains a third row, "Mit einem anderen Gerät" (the copy
  `recovery.md` planned). Its screen holds the QR code, the 12 characters, "Angemeldet als …" and
  one line on where to look on the other device. One scoped effect opens the session, waits, opens
  the offer and adopts the key; leaving the screen closes the scope, which closes the session.
  When five minutes pass it shows "Der Code ist abgelaufen" and "Neuen Code zeigen", which asks
  for "Kurz bestätigen" first if the sign-in is older than ten minutes.
- **Old device.** Geräte gains "Gerät koppeln". Its screen has the scanner on iOS and Android (3b)
  and the field `XXXX-XXXX-XXXX` everywhere, then the question with the device's label, the owner
  check (native), and "Gesendet. Das neue Gerät öffnet jetzt dein Notizbuch." Geräte lists the new
  device by its name once it has written it.
- **Where the code lives.**
  - `packages/e2ee/src/pairing/Pairing.ts`: the code, the fingerprint, sealing and opening the
    offer; `wire/Pairing.ts`; `format/Base32.ts` (Crockford, shared with `RecoveryCode.ts`).
  - `packages/api/src/Pairing.ts`.
  - `apps/server/src/keys/PairingStore.ts` and the table in `KeyTables.ts`, the handlers beside
    `KeyCalls.ts`, and the `LISTEN` that wakes waits.
  - `apps/app/src/features/keys/Pairing.ts` and `PairingState.ts` (effects and atoms),
    `ShowCodeScreen.tsx` and `PairDeviceScreen.tsx`, routes in `app/(keys)/`.
  - `packages/ui/src/QrCode.tsx`: a QR matrix from `qrcode-generator`, drawn with
    `react-native-svg`. Domain-free, so the Notfallkarte's QR code can use it later.
  - 3b: `apps/app/src/infra/camera/` (`CodeScanner.tsx` with `expo-camera`'s `CameraView`,
    `CodeScanner.web.tsx` without one), and the owner check from #215's adapter.

## 8. Tests

Each guards behavior someone relies on, at the lowest layer that fails without it.

- **`packages/e2ee` vectors and failures.** A fixed vector for the code, the fingerprint and the
  offer through the `CryptoSuite` test layer. The parser's leniency. An offer opens only with the
  right `dk`, `psk`, account, pairing id and generation; an offer sealed without `psk` fails, as
  `recovery.md` section 8 asks; a swapped `ek` fails the fingerprint.
- **Server (PostgreSQL).** `open` replaces; `find` answers only the account's other session;
  `offer` refuses another account, an expired session, another session's second offer, an older
  generation and a due renewal, and writes its event in the same transaction; `rotate` and a
  removal delete open sessions; `wait` sends an offer that came first and one that comes later,
  driven by a `Deferred`, and ends at expiry on the `TestClock`.
- **App (`NotebookKeys` with `KeyServerTesting`).** Pairing adopts R at the newest generation;
  an offer one generation behind leaves the device locked with a reason; a public computer adopts
  without a seed; a device behind a renewal pairs and sends its wrapper again.
- **Mutation checks.** Dropping `psk` from `k` fails the forged-offer test; skipping the
  fingerprint fails the swapped-key test; offering while a renewal is due fails the server test.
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
   and vectors, the shared Crockford module, the `Pairing` group, `pairing_session` and its
   migration, `PairingStore` with `rotate` and the expiry sweep deleting sessions, the event,
   both screens with the QR code shown and typed, `QrCode`, the scenario and its E2E test, the
   atlas, this ADR, and `recovery.md`'s and `encryption.md`'s pairing text. JS only: it ships over
   the air to every installed app. Stacked on #245 (it needs `key_renewal`, the wrapper binding
   and `rotate`). Effort xhigh, review budget 5 (encryption).
2. **3b, `m3/pairing-scan`: scan with the camera.** `expo-camera` and its config plugin with the
   permission text ("Studienbuch liest mit der Kamera den Code zum Koppeln. Kein Bild verlässt
   dein Gerät."), the scanner adapter, the owner check through #215's module. A store build.
   Before merging, ask the legal thread whether the privacy notice needs a camera line; M4's
   photos will need one anyway.
3. **PR 4 (alerts and mail, D65)** shows `paired` events with the device and method.

Follow-ups this enables but doesn't build: the Notfallkarte's QR code on the PDF and "QR-Code
scannen" in "Notfallkarte eingeben" (`recovery.md` planned both), which reuse `QrCode` and the
scanner.

## 10. What this leaves out

- **A server that attacks actively** gets one guess per pairing at 2^-30, and can still withhold
  the newest generation from both devices (rollback), as `recovery.md` concedes. Key
  transparency remains the fix.
- **The server colluding with someone who photographs the code** can swap the key with the
  fingerprint in hand. That needs the operator and a camera in the room.
- **A student who approves someone else's device** after the question, the owner check and the
  label gives that device the notebook until they remove it. The alert shows it; nothing can
  take back what that device already read.
- **No pairing offline.** Both devices need the server, as every unlock does. The screens say
  so.
- **No pairing for demo personas**, whose sign-in already hands R to the device (ADR 0027).

## 11. Changes to other documents (in 3a)

| Document | Change |
| --- | --- |
| `recovery.md` "Pairing (M3)" and section 7 | the 12-character code replaces the 56-byte QR payload; the calls become `open`, `find`, `offer`, `wait`, `close`; `pairing_session` gains `label` and loses the separate "offered by client" |
| `recovery.md` "Screens and their copy" | the old device's question names the label and says "gerade von seinem Bildschirm abgelesen" |
| `encryption.md` section 8 | pairing: the new device shows a code the old device scans or types; point to this design's ADR |
| atlas | pairing moves from planned to built: `packages/e2ee` pairing, the `Pairing` API, `PairingStore`, the two screens |
| `domain.md` glossary, AGENTS.md | "Gerät koppeln" exists already; no change |

## Sources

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
  `packages/api/src/Keys.ts`, `apps/server/src/keys/KeyTables.ts`,
  `apps/app/src/features/keys/NotebookKeys.ts`, ADR 0033 and ADR 0036.
