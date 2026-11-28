# One-shot native DEV execution trigger

The native workflow is new on DEV and may not be registered for workflow_dispatch before it exists on the default branch. No default-branch publication is needed for this DEV test.

A deliberate creation of `execution/native-exact-20261128-02cf8dc3` can run the reviewed workflow on that ref. Updates to that branch do not run the simulator. Ordinary DEV pushes, PRs and schedules do not run it. The exact named ref is created only after normal source CI, serial merge and actual DEV deployment have passed. Its commit must equal the qualified DEV tip. Creating other refs does not match the filter.

The one-shot route uses the already-proved public recipient certificate in `KC_NATIVE_EVIDENCE_CERTIFICATE`, never a private recovery key. Its short-lived unique single-object upload capability is the existing sealed secret. Candidate source and immutable web target remain pinned. An absent or stale capability stops before build; the 90-minute bound and private-only evidence policy remain unchanged.

Harmless non-default Ubuntu push mechanics were verified before this change. The simulator itself is not a trigger probe. After evidence is durably recovered into owner-only Drive, clear the scoped upload secret. Keep the execution ref as an audit record; no need to delete/recreate it, which could cause another run.
