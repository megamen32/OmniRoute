# Roadmap: OmniRoute release

## Phases

- [ ] **Phase 1: Upstream update and ZCode consumer repair**

## Phase Details

### Phase 1: Upstream update and ZCode consumer repair

**Goal:** Update deployed OmniRoute to upstream HEAD and make both requested GLM routes reply in native OpenCode.
**Mode:** mvp
**Depends on:** Nothing
**Requirements:** UPD-01, GLM-01, GLM-02, CFG-01
**Success Criteria**:

1. Live runtime identifies current upstream version and preserves old deployment for rollback.
2. Each GLM model returns a native OpenCode reply through the explicit zc route.
3. OpenCode alone has the three-model selection; OmniRoute catalog remains complete.
   **Plans:** 1 plan
   Plans:

- [ ] 01-01-PLAN.md — update, bounded adapter repair, deployment and consumer proof
