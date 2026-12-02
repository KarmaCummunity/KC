# First launch qualification checkpoint

The normal dev-to-main release PR must receive full PR-context CI. A version-only
checkpoint that suppresses push/PR CI is not itself the final qualification head.
This explicit release checkpoint changes VERSION through the protected DEV queue;
the existing post-merge bookkeeping workflow recognizes an explicit VERSION edit
and does not create another automatic version-only commit.

Do not dispatch CI without PR context and call its partial results release proof.
Do not change required checks, force-push history or bypass the queue.

## Production inputs

The frozen production scope selects 80 migration versions, existing 79 through
0093 and pending 0094_verified_edge_caller. Versions0095-0101 remain deferred,
including0097,0098 and0100. Verify materialized migration hashes, config hash,
expected live ledger and handler overlays again for the eventual exact release
head. Preserve existing production deletion and retention behavior.

## Remaining gates

- Full normal release CI on the exact new head, with strict migration notes and
  the real base judge. A failed or skipped gate stays a blocker.
- Production backup recovery verification. Encrypted payload checksums prove
  integrity, not decryptability or a successful restore. Verify public recipient
  before using the private key. No live database restore is authorized here.
- Factual non-age legal wording and provider/retention information. The approved
  18+ correction and no-new-prompt decision do not settle unrelated notice rules.
- Approved normal production deployment: recheck live ledger, fixed-argument
  read-only plan, dry run, apply only selected inputs, smoke and tag. Do not
  automatically reverse SQL or restore stale scheduler credentials on rollback.
- A signed, installable exact PROD build followed by matching real-device proof
  for startup, guest browsing/back, media denial, and notification consent and
  delivery. DEV TestFlight and simulator results are separate evidence.
- Automatic App Review submission only after those exact-candidate gates.
  Public store release remains manual. No new charges are authorized.

Keep release PR auto-merge off. Disabled nightlies stay disabled until the
operative source and all report callers publish only safe numeric counts.
