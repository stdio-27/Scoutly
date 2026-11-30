# Prompt 12 decisions

## Versioned policy acceptance

- Keep version 1 compatible with earlier sign-in clients and consent records. When either configured version changes, a legacy sign-in gets an authenticated session for policy review without recording consent to the changed version. Acceptance must name both current versions to prevent a stale screen from accepting unseen text.
- Allow session checks, policy review, refresh and sign-out while acceptance is pending. Gate authenticated product access at the API so an existing session cannot skip the re-prompt. Data-rights routes will also be exempt so users can exercise those rights without accepting an update.
- Deploy policy text together with its version. Consent records remain append-only and scoped to the account.
