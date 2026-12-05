# OmniRoute local release

## What This Is

Existing OmniRoute checkout used to ship the owner-authorized upstream update and ZCode adapter repair.

## Core Value

OpenCode can use GLM 5.3 Flash and GLM 5.3 through the real ZCode backend.

## Requirements

### Validated

Existing runtime and provider state remain preserved.

### Active

- Update deployed OmniRoute to upstream HEAD.
- Repair incompatible ZCode createSession persistence.
- Keep the three-model selection only in OpenCode, without reducing the OmniRoute catalog.

### Out of Scope

Purchases, unrelated source WIP, changing native ZCode/Herder core or existing sessions.

## Context

Live3.8.52 runs from this selected existing fork at75714612bc. Old /opt/omniroute/3.8.51 and its foreign WIP remain preserved. Native OpenCode lists5explicit OmniRoute models: original3 plus cx/Luna and cx/Sol6.1; user cancelled49cx. GLMs/Luna replied; MiniMax quota and Sol account access remain external blockers.

## Constraints

Use existing checkout, no new clone/worktree. Preserve historical branches. Deliver owned source on the owner fork main. Secrets stay in existing runtime state.

## Key Decisions

| Decision                                                                   | Rationale                                       | Outcome                                                       |
| -------------------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------- |
| Pin pristine installed ZCode server artifact through supported environment | Herder-specific runtime has fixed shared socket | Current source canary reaches createSession schema validation |
