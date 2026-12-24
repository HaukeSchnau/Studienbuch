# Over-the-air updates

Beta serves the JavaScript of its release to the native builds that point at it, signed by main's CI
([ADR 0041](../adr/0041-over-the-air-updates-signed-by-main.md)). A phone asks at each launch and
when it comes back on screen after 30 minutes, keeps running what it has, downloads a newer update in
the background and runs it from its next launch, or when it leaves the Übersicht for the background
([ADR 0044](../adr/0044-updates-run-when-the-app-leaves-its-first-screen.md)). Previews and dev
instances serve no updates.

## When a pull request changes the native fingerprint

Calder's comment on a pull request says whether it changes the native fingerprint of the main commit it left from, and what moved. If it does, phones take no update from its merge on until they install the store build that merge makes, so before a release that must reach phones, such as the new Halbjahr, merge it early enough for testers to install that build, or hold it until after.

The fingerprint covers the native dependencies, the config plugins, the whole Expo config from `apps/app/app.config.ts` (its web part too) and the files it names, the native code under `apps/app/modules/` and the update certificate. It leaves out the app version in `apps/app/package.json` and the build numbers, so raising the version after a store release keeps phones on updates (`apps/app/fingerprint.test.ts` checks both).

## When an update misbehaves

The usual fix is a revert on main: its release's update is newer than the bad one, so phones take it
like any other. When phones should drop the update sooner, or the fix waits, roll the release back
while it still runs on beta. First check that the oldest store build testers still use meets the
server's contract minimum (`Sync.UpdateRequired`): a phone rolled back to a build below it can't
sync until the next release.

```sh
ssh srv-2 sudo -n fleet console studienbuch-beta updates roll-back
```

From then on beta answers every check with the release's signed rollBackToEmbedded directive. A phone
that launches, or comes back on screen after 30 minutes, drops this release's update and every older
one, and from its next launch, or when it leaves the Übersicht for the background, runs the
JavaScript its store build was installed with. Its data stays: only the code changes.

- `updates status` says whether phones get the update or the rollback.
- `updates resume` serves the update again, to phones that haven't checked since the rollback. A
  phone that already rolled back takes no update older than the directive, so it waits for the next
  release.
- The next deploy of beta ends the rollback by itself, because the row names the revision it rolled
  back, and its update is newer than the directive. If that release is bad too, roll it back again.

An update that crashes the app as it starts needs the rollback too: in our test expo-updates didn't
drop such an update by itself, but each launch still asked the server before the crash, so the
directive reached the phone, and the launch after ran the store build's code.

Rolling beta itself back to an older release doesn't move phones: its signatures are older than the
update they run, and so is its directive. A release that changes the native fingerprint answers the
old builds "no update", so a bad update stays on them until testers install the new build. In both
cases roll the update back first.

Check it worked from the server's log: each check logs `GET /api/updates/manifest` with its status,
and nothing about the phone. A TestFlight or Play build made from the bad release, by a native change
or by the nightly refresh, embeds the same code, and the directive changes nothing on it: only a
revert helps there.

## When testers need a new store build

A push to main builds for TestFlight and Play only when it changes the native fingerprint, the build
command or the CI shell. Every night at 05:30 `testflight-refresh` and `play-refresh` build main's head
when the app's files changed since the last refresh. To build it now, such as when the newest TestFlight
build expires after 90 days:

```sh
calder trigger studienbuch --inputs '{"store":"refresh"}'
```

Both are skipped while beta doesn't run main's head, for example because its checks failed.

## Where the key lives

The private key is the Calder secret `updates-signing-key`, SOPS `ci/studienbuch/updates-signing-key`
in fleet, a `defaultBranchSecret`: only pushes to main, their schedules and manual runs get it, and
only the `sign-updates` step reads it. Calder's controller on srv-2 holds it, as it holds the store
keys; no Studienbuch server does. The step refuses to publish a signature the pinned certificate
doesn't accept. The certificate the apps pin is
`apps/app/updates/certificate.pem`, RSA-2048 with key id `main`, valid until 11 December 2036.

## Rotating the key

Rotate when the key may have leaked, and before the certificate expires. An expired certificate
makes phones refuse every update; they keep running what they have.

1. Make a new key pair:

   ```sh
   openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out key.pem
   openssl req -new -x509 -key key.pem -out certificate.pem -days 3653 \
     -subj "/CN=Studienbuch updates/O=Urbs UG" \
     -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning"
   ```

2. In fleet, replace the SOPS value (`docs/expo-apps.md`, "Credentials"):
   `jq -Rs . <key.pem | sops set --value-stdin secrets/secrets.yaml '["ci"]["studienbuch"]["updates-signing-key"]'`,
   then `just sync-secrets`, and merge the fleet pull request. Delete `key.pem`.
3. In Studienbuch, commit the new `certificate.pem` to `apps/app/updates/`. The native fingerprint
   hashes it, so the merge makes new store builds, and their updates are signed with the new key.
   Between steps 2 and 3, `sign-updates` fails on main, because the new key doesn't match the old
   certificate; merge both close together.
4. Testers install the new build. Beta answers the old builds "no update" from then on, since their
   runtime version is the old one, so they keep the code they run.

A leaked key stays good on every build installed before the rotation, until it expires, but only for
someone who can answer as beta. Until testers have updated, watch beta closely.
