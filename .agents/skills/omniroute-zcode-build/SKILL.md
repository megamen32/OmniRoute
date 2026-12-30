---
name: omniroute-zcode-build
description: Build OmniRoute with automatic ZCode native runtime resolution.
---

# OmniRoute ZCode build

Run builds through the project entry points on server-44. The build entry point
automatically resolves the installed ZCode native runtime with
`scripts/build/resolve-zcode-runtime.mjs`.

The resolver reads `~/.zcode/server/current.json`, falls back to the newest
complete release, and repairs stale literal `ZCODE_NATIVE_RUNTIME=undefined`.
An explicitly configured runtime must contain `node`, `server-core.js`, and
`zcode.cjs`. Do not add a manual runtime export to build commands.

For a focused check, run:

```bash
node --import tsx/esm --test tests/unit/resolve-zcode-runtime.test.ts
```
