# Explicit production launch inputs

This directory prepares a production release without applying DEV-only infrastructure or unapproved deletion/retention changes. It is not authorization to deploy.

`production-scope.json` classifies every numbered migration and binds its bytes. New, missing, changed, duplicate or unclassified migration inputs fail closed. Existing production history through 0093 stays included. Proposed launch forward SQL is 0094 and 0097. All other later migrations have explicit deferred reasons. The complete DEV migration tree and DEV tests remain intact.

The production source tree still comes from the normal DEV-to-MAIN release. `scripts/production-scope.mjs materialize <outside-source-directory>` builds the exact CLI inputs; production schema preflight, ledger monitoring, store readiness and the frozen read-only planner use the same selection. No history repair, synthetic ledger rows, legacy mode change or production `--include-all` is introduced.

Production function overlays are copies of the handlers already present in MAIN `5e84da4aa8a51615114663a2d8ff34159cd28aa7`. Hashes are part of the scope. They preserve the 30-day account-deletion grace, existing purge behavior and post-images-only orphan cleanup (24-hour minimum age). They do not add the DEV re-sweep, avatar cleanup, private-upload cleanup or retained counterpart records. Shared dependencies still come from the release tree and must pass preserved-handler tests and exact production-schema validation.

Policy-specific SQL tests under `tests/previous-policy` preserve the previous release's assertions rather than weakening the DEV tests. The production lane runs the other current SQL tests, including the post-read visibility regression, and negative checks that deferred surfaces are absent. Named test exclusions cover only their deferred subject. New SQL tests run by default.

## Important release constraints

- The 885-file MAIN-to-DEV release delta still needs full normal release CI, source review, smoke and exact signed-device evidence. Narrow database effects are not whole-release qualification.
- Production-shaped SQL must pass in CI. Local script and mocked-I/O results are insufficient.
- Deferring lower-numbered migrations while applying 0097 creates intentional production numbering gaps. Future activation is a separate reviewed migration-history/cutover decision. The normal CLI continues to refuse out-of-order apply. This change does not authorize working around that refusal.
- The full retention/cleanup policy remains deferred, not rejected or approved.
- Production promotion, store-lane enabling and any public release remain separate from this DEV preparation. Public App Store release stays manual.
- Never use simulator or DEV build evidence to qualify a different production binary. Review notes remain unsent until the exact production candidate is verified.

## Validation

Repository script tests include staging, negative input, old-handler and planner-consistency cases. Backend CI builds both full DEV and production-shaped scratch databases. Edge CI type-checks and tests preserved production handlers. Migration SQL is immutable.


The backend lane also assesses the unchanged79-version schema and a contiguous80-version credential-only alternative (through0094). These are compatibility experiments, not rollout selections. The79-version run preserves MAIN scheduler assertions. Both alternatives exclude only0097-specific assertions in addition to the same deferred-feature assertions. The80-version alternative avoids numbering gaps and retains verified caller isolation, while deferring the post-read performance change. Runtime latency and exact candidate qualification still matter.
