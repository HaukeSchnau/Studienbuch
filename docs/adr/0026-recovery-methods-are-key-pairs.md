# Recovery methods are key pairs

Status: accepted 2026-10-29 ([D58](https://files.schnau.dev/html/studienbuch-roadmap/#D58))

Every way back to an account's root key is a wrapper with a key pair. The method's secret derives a seed and a MAC key with HKDF, bound to the account, and the seed an X-Wing key pair: a device's random seed in its keychain, a passkey's PRF output, or the 16 bytes of a Notfallkarte. The server stores the public key in a statement and the root key of each generation sealed to it. Renewing the root key after a lost phone therefore seals the new key to every wrapper with no method present: the card in a drawer keeps working, and the student's other devices find the new key in their own seal.

The server holds every public key, so it could seal a key of its own choosing, and a thief who copied an old root key could sign with that generation's identity key. Four checks stop a device from adopting a planted key or keeping a planted wrapper:

- Each generation's key record is signed by its own identity key and linked from the previous generation's.
- Each statement carries an anchor: an HMAC under the method's MAC key over the statement and the identity key of the generation it was created at. Only the secret can produce it.
- Each statement carries an endorsement by the newest generation's identity key. A renewal re-endorses only the wrappers the previous generation endorsed, and seals only to wrappers the new generation endorses. Recovery accepts a statement only if the newest generation endorses it.
- A recovering device accepts a root key only if the anchor verifies, every link from the anchor's generation to the newest record verifies, the seal is for the newest generation, and the key derives that record's identity and sealing keys.

What holds depends on the server. Against a leaked dump and a server that only reads, a stolen generation's key opens nothing written after the next renewal. A way in that the thief added while that generation was current survives the renewal, which re-endorses it, unless the student removes it first; a renewal drops a passkey wrapper an older build derived from an empty PRF output. A server that attacks and also holds an old generation's root key or space key does more. Before the renewal, it can list a wrapper of its own, endorsed with the stolen key, so the renewal seals the new key to it. After it, it can withhold the new generation from a device still on the old one or fork a successor for that device, and serve the fork, or the old generation, to a new device that recovers with a card or passkey created before the theft. A device that holds or remembers a later generation refuses any chain that leaves it, and seals new writes only under the highest key epoch it holds. No card or passkey can tell the rest apart, because everything it ever authenticated stays valid and the server can replay it. Key transparency is the fix: a log of every account's key records and wrappers that a witness outside the server cosigns, and that every device of the account checks before it recovers or seals.

The Notfallkarte's code is 128 random bits and a CRC-12 in 28 Crockford base32 characters. The CRC catches every mistyped character and every swap of two neighbours before anything reaches the server, so a typo and a wrong card get different messages. With 128 bits, a leaked dump can't be attacked offline, so no slow KDF is needed.

Reasoning: [recovery.md](https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/recovery.md), sections 1 and 7.
