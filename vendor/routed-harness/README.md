# Vendored: routed-harness

`plugin/` here is a verbatim copy of the `plugin/` directory from
[Jima-J9M1/routed-harness-](https://github.com/Jima-J9M1/routed-harness-) (commit
`5dac0190235da5e90fec560bb7df0ccdeee6bf4e`, the user's own TRP2 Week 1 submission — a Pi plugin
that picks the model and effort tier per call, prices each switch against the warm cache, and
explains itself). Vendored rather than installed as an npm dependency because it isn't published
to a registry; Pi loads a plugin by file path (`--extension <path>`), per its own
`plugin/package.json`: `"pi": { "extensions": ["src/index.ts"] }`.

Only `plugin/test/` was dropped (its own test suite, not needed to run the plugin). Everything
else — `plugin/src/`, `plugin/policy.yaml`, `plugin/models.yaml`, `plugin/README.md` — is
unmodified.

Used by `src/stageLoop/routedHarness/wireRunner.ts` as the real `StageRunner` for the order
pipeline's stage loop (todo.md item 4), via `createRoutedHarnessRunner`
(`src/stageLoop/routedHarness/routedHarnessRunner.ts`). `plugin/models.yaml` and `plugin/policy.yaml`
are the plugin's own defaults, kept here for reference; this project's actual model pool is
`configs/models-simhours.yaml` (a disclosed placeholder — see that file's own header comment).

Not relicensed or reused as original work: this file exists so a reader of the harness's own
code submission knows exactly where `vendor/routed-harness/` came from and why it's here.
