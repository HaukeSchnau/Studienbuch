# Over-the-air updates

Beta serves the JavaScript of its release to the native builds that point at it, signed by main's CI
([ADR 0040](../adr/0040-over-the-air-updates-signed-by-main.md)). A phone asks at each launch, keeps
running what it has, downloads a newer update in the background and runs it from its next launch.
Previews and dev instances serve no updates.

## When an update misbehaves

The usual fix is a revert on main: its release's update is newer than the bad one, so phones take it
like any other. When phones should drop the update sooner, or the fix waits, roll the release back:

```sh
ssh srv-2 sudo -n fleet console studienbuch-beta updates roll-back
```

From then on beta answers every launch with the release's signed rollBackToEmbedded directive. A phone
that launches drops this release's update and every older one, and from its next launch runs the
JavaScript its store build was installed with. Its data stays: only the code changes.

- `updates status` says whether phones get the update or the rollback.
- `updates resume` serves the update again, to phones that haven't launched since the rollback. A
  phone that already rolled back takes no update older than the directive, so it waits for the next
  release.
- The next deploy of beta ends the rollback by itself, because the row names the revision it rolled
  back, and its update is newer than the directive. If that release is bad too, roll it back again.

Check it worked from the server's log: each launch logs `GET /api/updates/manifest` with its status,
and nothing about the phone. While every app change also makes new store builds, a TestFlight or
Play build of the bad release embeds the same code, and the directive changes nothing on it: only a
revert helps there.

## Where the key lives

The private key is the Calder secret `updates-signing-key`, SOPS `ci/studienbuch/updates-signing-key`
in fleet, a `defaultBranchSecret`: only pushes to main, their schedules and manual runs get it, and
only the `sign-updates` step reads it. No server holds it. The certificate the apps pin is
`apps/app/updates/certificate.pem`, RSA-2048 with key id `main`, valid until 11 December 2036.

## Rotating the key

Rotate when the key may have leaked, and before the certificate expires. An expired certificate
makes phones refuse every update; they keep running what they have.

1. Make a new key pair, the private key as PKCS#8, which `sign-updates` reads:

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
4. Testers install the new build. Beta answers the old builds "no update" from then on, since their
   runtime version is the old one, so they keep the code they run.

A leaked key stays good on every build installed before the rotation, until it expires, but only for
someone who can answer as beta. Until testers have updated, watch beta closely.
