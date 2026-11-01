# Isolated ZCode inference profiles

OmniRoute can select an independently signed-in native ZCode data directory for
each stored connection. No profile is enabled by this change alone.

## Operator configuration

Set the process environment variable `ZCODE_RUNTIME_PROFILES` to a JSON object
mapping aliases to existing absolute data-base directories, for example:

```json
{ "china": "/srv/zcode-profiles/china", "global": "/srv/zcode-profiles/global" }
```

On the stored provider connection, set
`providerSpecificData.zcodeRuntimeProfile` to an alias such as `global`.
Integrations constructing `ZcodeExecutor` directly can set `runtimeProfile`.
An explicit connection alias takes precedence. Request-body fields are not used
to select a profile, and no arbitrary environment values are accepted.

The selected child receives only a `ZCODE_DATA_BASE_DIR` override. ZCode resolves
its settings and credentials beneath `<base>/.zcode/v2`. Aliases must identify
distinct existing directories. Relative paths, unknown aliases, overlapping
roots, the default home directory, and symlinked credential stores are rejected
before a native process is started. Errors do not expose the directory path.

With no alias selected, existing behavior is unchanged. A selected but invalid
alias fails closed; it never falls back to the default account.

## Activation and rollback

1. Preserve the existing desktop and inference sessions.
2. Obtain approval for the new account profile and complete the official sign-in
   flow in the isolated directory. Do not copy or decrypt another profile's
   credentials.
3. Verify the actual account and region in the official UI. Alias names are
   operator labels, not proof of identity.
4. Configure the server-owned alias map and select the alias on the intended
   connection. Verify a bounded inference request uses the intended account.
5. To roll back routing, restore the previous connection metadata/environment.
   Leave both profiles and their session data intact.

## Remote desktop limitation

ZCode desktop remote attachment can automatically provision the desktop account
into the target runtime, including on reconnect. This OmniRoute feature does not
disable or patch that upstream behavior. Do not attach a desktop signed into a
different account to the isolated inference runtime. Keep remote desktop
workspaces and independent inference profiles separate.

The executor uses only native initialization, model selection, and text inference
RPCs; it does not send provisioning calls or launch autonomous coding sessions.
Each request creates and closes its own client. Tests cover repeated independent
profile selection, real fixture subprocess environment propagation, unchanged
account markers, fail-closed validation, and no provisioning RPC calls.
