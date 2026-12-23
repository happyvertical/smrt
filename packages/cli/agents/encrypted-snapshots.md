# Encrypted snapshots (HVSF v2, #4797, #4811)

`smrt app backup --encrypted` and `smrt app export --encrypted` write one
encrypted snapshot file so a backup can leave the machine (a file, the user's
Drive, the vault) without the target reading it. Plaintext stays the default.
Source: `src/app/snapshot-framing.ts` (framing, `writeEncryptedSnapshot`,
`verifySnapshot`, `decryptSnapshot`) and `src/app/snapshot-archive.ts` (the
data-root archive). Both are exported from `@happyvertical/smrt-cli/app`.

## Keys

Keys come only from an injected `SnapshotKeyProvider`
(`AppCommandDependencies.snapshotKeys`; the vault key lifecycle, #4785,
supplies it). `sealingKey()` returns account, device, key generation, key ID,
a 32-byte key and a fresh snapshot sequence; `openingKey({ accountId,
generation, keyId })` returns the key for any retained generation, so
snapshots sealed before a rotation stay readable. The framing takes ownership
of returned key bytes and zeroes them. No provider means `--encrypted` fails
closed. Keys never appear in arguments, environment, output or errors.
A provider whose host owns the sequence counter may add
`advanceSealingSequence(above)` (`createLifecycleSnapshotKeys` offers it when
given `advanceSequence`); `restore-latest` calls it with the relay head so a
restored device's next seal is above it.

The raw vault data key is never used to seal or open an envelope. Each
operation derives one purpose subkey, `HKDF-SHA256(dataKey, salt = empty, info =
"smrt-hvsf-v2", 32 bytes)` (`deriveSnapshotSubkey`), uses it for every record
and zeroes it. An HVSF envelope therefore does not authenticate under the raw
data key, under another HKDF label, or for any other consumer of the same data
key; the key ID in the envelope still names the data key.

## Format

```text
header (72 bytes fixed + device ID, clear)
  "HVSF" | version 2 | kind (1 data-root, 2 export-bundle)
  | device ID length u16 (1 to 255)
  generation u64 | sequence u64 | key ID (16) | snapshot ID (16, random)
  chunk size u32 | chunk count u32 | total length u64
  producing device ID (UTF-8, no control characters)
record × (chunk count + 1): length u32 | SDK v1 vault envelope
```

Every envelope uses the SDK v1 envelope (`@happyvertical/encryption/
vault-snapshot`, no compression), sealed with the HKDF subkey above, with context `{ accountId, deviceId,
sequence }`. Its payload is a copy of the 72-byte fixed header (which includes
the device ID length; the device ID itself is authenticated by the envelope
context), record type (1 chunk,
2 manifest), record index u32, then the chunk bytes or, for the manifest,
total length u64, the SHA-256 of the plaintext and the history below. All
chunks except the last are exactly the chunk size. Integers are big-endian.

```text
history (in the manifest record, encrypted and authenticated)
  1 linked, 2 standalone (u8) | entry count u16
  256 slots × (sequence u64 | manifest digest 32), newest first, unused zero
```

Version 1 is the same without the history: its manifest ends after the digest
and its subkey label is `smrt-hvsf-v1`. It is read, from every target, and never
written; `put` refuses it. The version byte is part of the authenticated header
copy and selects the subkey, so a file relabelled as the other version fails.
How an existing vault account carries on:
[upgrading](#upgrading-from-format-1).

`data-root` plaintext is an HVSA v1 archive: `"HVSA" 0x01`, then entries
`type u8 (1 dir, 2 file) | path length u16 | UTF-8 relative path |
(file) size u64 | bytes`, ending with type 0. Only directories and regular
files; a symbolic link, special file, or a name restore would refuse (a
backslash, or invalid UTF-8) fails the backup up front, so every successful
backup is restorable. All writes loop until complete and the written size is
checked before publication.
`export-bundle` plaintext is the logical bundle JSON.

## Relay-visible metadata

Anything in the file header is readable by whoever holds the file, including a
relay that stores it without parsing it. It is: format version, kind (data root
or export bundle), key generation, snapshot sequence, key ID, random snapshot
ID, chunk size, chunk count, exact plaintext length, and the **producing device
ID**. The device ID is clear on purpose: a device lost with its laptop must not
take the knowledge of which device produced the file with it, and a new device
restores with only the file and the vault key. It is already visible to the
relay as the authenticated uploader. Account ID, plaintext and keys never
appear in this file header. `readSnapshotHeader` returns these fields without authenticating them,
and `snapshotReport` (backup and export output) prints the device ID next to
the sequence.

The relay is blind to **content**, not to metadata or account activity:

| Surface | Visible to the relay or storage operator |
| --- | --- |
| HVSF file | All clear fields above, record lengths/boundaries, encrypted record count, exact plaintext length and ciphertext length. The history has a fixed size and is encrypted, so neither its entries nor their count show. Archived filenames, individual file sizes/counts, content and the plaintext digest stay encrypted. |
| Authenticated protocol | Account and device IDs, the device public key, request timestamps/nonces/signatures, snapshot sequences and upload IDs. The relay knows the account ID from authentication even though the HVSF file does not contain it. Storage keys and logs may use a derived account handle; hashing a handle does not hide linkage between that account's requests. |
| Upload/storage | Transport chunk size/count/index, uploaded and retained byte/count totals, ciphertext SHA-256 digests, creation/expiry/retention/deletion times, and which sequence is latest. Transport chunks are independent of HVSF's encrypted records. |
| Network/access | Request timing, sizes, frequency, download/delete activity, and any client network address/HTTP metadata exposed to the chosen deployment or its proxy. Devices and activity can be correlated within an account. |

No key material is sent to the relay. This format offers neither metadata
anonymity nor padding to hide lengths. Deployment logs must still follow the
relay's policy: no bodies, signatures, nonces or raw account IDs. Possession of
stored ciphertext alone does not reveal archived filenames or plaintext.

## Limits

Chunk size 4 KiB to 8 MiB − 77 bytes (default 4 MiB); total plaintext at
most 1 TiB; chunk count at most 2³² − 1. Memory is one chunk plus one envelope.
The data-root archive streams, so encrypted backups avoid the logical export's
512 MB bundle and 256 MB asset limits; an encrypted export still builds the
bundle in memory under those limits.

## Restore and failure modes

`decryptSnapshot({ source, destination, context, keys, minimumGeneration?,
expectedKind? })` requires the account ID (it selects the vault key). Device ID
and sequence are optional in `context`: omit them to restore on a new device
from the file and the vault key alone (they are then taken from the header and
authenticated by every envelope), or pass them, for example to enforce
rollback protection from trusted state, and the file must match exactly.
Before any key lookup or allocation it checks the header bounds, sequence,
optional generation floor and kind, and that the file length equals the exact
length the header implies. Each record must have its exact expected length,
the header's key ID, authenticate under the expected context, carry an
identical header copy, and the expected type and index; the manifest must
match the count, length and digest, with no trailing bytes. So truncation,
reordering, duplication, cross-snapshot splicing, wrong context, header edits
and key generation substitution all fail.

Plaintext is staged in an owner-only sibling (`.<name>.<pid>.<random>.partial`)
and published only after the manifest verifies: a `data-root` snapshot becomes
a new 0700 candidate directory (0600 files), an `export-bundle` a new 0600
file. Any failure removes the staging path; `destination` is never replaced and
the live state root is never swapped (restore-latest is a later slice).
Encrypted bundles cannot be passed to `smrt app import` yet; decrypt first.
Writing uses an owner-only ciphertext temp file published with `link()` and
removed on success or failure. Snapshot length is public.

## History: rollback and fork detection (#4811)

The relay is blind and untrusted. It cannot make or change a snapshot, but it
could present an old one, or one of two real histories. Each vault snapshot
therefore names the snapshots before it.

- A snapshot is identified by its **manifest digest**: SHA-256 over a domain
  tag, account ID, device ID and the manifest payload (`chain.manifestDigest`).
- Its manifest lists the predecessor and up to 256 snapshots in all, each with
  sequence and digest. Links are by digest, not by "sequence minus one":
  sequences may be skipped. The account's first snapshot is linked with no
  entries.
- The list comes from the publishing device's own `vault-sync.json` under the
  writer lease (`target.lineage()`), never from the relay, and `put` refuses a
  snapshot that does not follow it. File and Drive backups and exports are
  `standalone`; they never restore as a vault head.
- A device records the same list for its position in `vault-sync.json`.

The head alone carries the proof, so the relay stores nothing new and
retention may prune every older snapshot. What `restore-latest` verifies, on
the bytes it is about to install (`up-to-date` reads only the header and
manifest):

| This device | Verified | Refused as |
| --- | --- | --- |
| At sequence N, offered N | The digests are equal | `chain_forked` |
| At N, offered more | The head's list names N with the recorded digest | `chain_forked` when it names another digest, skips N, or starts after it |
| At N, offered less, or nothing | | `downgrade_refused` |
| At N, more than 256 snapshots behind | Nothing links the two | `chain_unverified` |
| No position yet | The snapshot is authentic and linked; its age is **not** proven | `chain_missing` when it is standalone |
| No position yet, offered format 1 | The snapshot is authentic; nothing about its history | `chain_unverified` |
| At a format 1 snapshot N, offered N | The digests are equal (before the digest is recorded: it is an authentic format 1 snapshot at N) | `chain_forked` |
| At a format 1 snapshot N, offered a later format 1 one, or a list that starts after N | Nothing links the two | `chain_unverified` |
| At a format 2 snapshot, offered a later format 1 one | No release publishes that | `chain_forked` |

`chain_forked` and `downgrade_refused` cannot be overridden. If the history is
really lost (the relay's store was replaced), start a new line with a
vault restart ([app-commands.md](app-commands.md)).

**Newer snapshot missing.** The relay reports the highest sequence it ever
committed (`highWaterSequence`). When that, or the highest value this device
recorded, is above the latest snapshot, a newer one existed and is gone, or its
commit is finishing at this moment or was cut off: `newer_snapshot_missing`. An
upload still in progress does not raise the mark. Trying again shortly settles
a commit that was finishing. `--accept-unverified-head` continues from the older
snapshot, records the gap as accepted, and does not ask about it again. The
mark is the relay's claim, so it only ever raises this question; a dishonest
relay can lower it to hide a gap from a device that never saw more, or raise
it: accepting an inflated mark silences the question up to that value. It never
moves the downgrade floor. An answer without a mark is a protocol error.
`--accept-unverified-head` also covers `chain_unverified`, and nothing else.

### Upgrading from format 1

Releases before #4811 wrote format 1 snapshots and a `vault-sync.json` that
records the sequence but no digest. Nothing has to be restarted or converted:

1. The record is read as a position whose digest is not known yet
   (`legacyPosition`). The app stays writable, and the first change rewrites the
   file. An earlier release cannot read the rewritten file.
2. The next backup, scheduled or not, reads the manifest of the snapshot it is
   based on back from the relay under the writer lease, authenticates it for this
   account and sequence, records its digest and publishes a format 2 snapshot
   that names it. If that snapshot cannot be read or verified, nothing is
   published (`integrity`, or `unavailable` when the relay is away) and the next
   run tries again. An `up-to-date` restore records the digest too.
3. A device at that same format 1 snapshot finds its position in the new list and
   follows without a flag.

These cases still need a person:

- A fresh device restoring a format 1 head, a device behind a later format 1
  head, and a device that was several format 1 snapshots behind when the first
  format 2 one was published: `--accept-unverified-head` (the same choice on the
  shell's restore screen), once.
- The account's format 1 head is permanently gone or damaged on the relay, or no
  retained key opens it: the writer cannot link to it. Keep its data with a
  [vault restart](app-commands.md).
- Every device must be upgraded: an earlier release cannot open format 2.

Until the digest is recorded the relay could present another authentic
format 1 snapshot with the same sequence, which the earlier releases could not
notice either. The first one read is recorded and holds from then on.

**The head fingerprint.** A device with no position, given an old but
consistent history by a relay that hides the rest, cannot notice. Neither can
the recovery code help: it unlocks the account's keys and its signed device
list, which say nothing about which snapshot is the latest. Compare the
fingerprint (60 bits, `ABCD-EFGH-JKLM`) instead. It covers account, sequence
and digest, so equal fingerprints mean the same snapshot and the same history.

```text
smrt app backups status                         on the device that has the data
smrt app restore-latest --expect-head <code>    on the new one
```

A different head is refused with `head_mismatch`. Backup, restore and adoption
print the fingerprint too. When no other device is left to compare with, the
sequence and what the restored data contains are the only checks.

**For a screen.** `vaultChainStatus(stateRoot)` from
`@happyvertical/smrt-app-runtime` gives the local position and fingerprint
without a request. `checkVaultHead({ stateRoot, vault, keys })` from
`@happyvertical/smrt-cli/app` compares the relay's head: `unfollowed`,
`in-sync`, `restore-available`, `no-snapshot`, `newer-snapshot-missing`,
`rolled-back`, `forked`, `unverified`, `unauthenticated`, `untrusted` or
`unreachable`. It takes no lease, records nothing and never throws, and reads
the first and last transport chunks (up to 8 MiB by default), so run it on
demand rather than on a short timer.

Not covered: a device that holds the current key and the writer lease can
publish any content; a relay can always withhold a new snapshot from a device
that is behind, which looks like nobody having published.

Tests: `vault-chain.test.ts` (one per attack), `vault-upgrade.test.ts` (format 1
and the upgrade), `vault-lineage.test.ts` in app-runtime.

### Filesystem durability and capability

File contents are flushed before publication. A data-root restore flushes each
file (including empty files), then its directories from the leaves to the
candidate root before renaming the candidate. On POSIX, publication flushes the
containing directory after `link()` or `rename()` and also flushes the ancestor
entries created for a new destination parent. Destination ancestors must be
caller-controlled and stable during the operation; the filesystem and storage
must honor the OS flush requests. Tests check syscall completion order and
injected I/O failures, not a physical power cut.

Directory flushing in this implementation is POSIX-only. Windows retains
mandatory file flushes and the existing publication behavior, but success does
not promise crash-durable directory entries on Windows. POSIX file/directory
flush failures are reported, never silently accepted. A failure **after** a
successful link or rename leaves the complete verified artifact in place:
durability could not be confirmed, so the operation reports an error. Inspect
that artifact before retrying; an existing destination is still never replaced.
A crash may leave a private temporary name alongside a valid published file.

Publishing an encrypted file requires atomic hard links. exFAT and some network
mounts do not provide them; permission restrictions can also prevent them. The
operation then fails with an actionable error to check permissions or select a
filesystem/target supporting hard links, and removes its temporary file.
There is deliberately no copy-and-rename fallback: Node's portable rename can
replace an existing target, which would violate snapshot publication's
no-overwrite guarantee. Unexpected I/O errors retain their original cause.
