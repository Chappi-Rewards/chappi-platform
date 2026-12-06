# Handoff

## What changed
- U00-4h: the brand side of campaigns in the contract and mock, following the campaign flow
  steps 1, 2 and 6. A brand builds a campaign with a forecast of matched stores and buyer-days,
  records its FCCPC certificate, launches it from the prefunded brand wallet, pauses, resumes or
  ends it, and gets the unspent budget back.
- A draft is refused if rewards per expected buyer-day fall below MIN_REWARD_PER_BUYER_DAY_KOBO.
  At current params that also keeps rewards at or above CAMPAIGN_MIN_REWARDS_SHARE_BPS of spend.
- Launch charges the budget and the setup fee, both shown on the draft; a campaign starts on its
  first day and ends after its last.
- params.ts gains CAMPAIGN_HOLDOUT_BPS and PLACEMENT_ATTRIBUTION_DAYS, with tests.
- The mock gains a brand user, Ngozi Eze of Sunrise Beverages, chosen by `mock-brand`.

## Decisions
- Campaigns are split: U00-4h brand lifecycle (this PR); U00-4i merchant opt-in, rewards on
  verified sales, buyer fees, held bonuses, holdout and results within the privacy minimum.
- The forecast uses 1.5 units per buyer-day, from the revenue model's sample campaign.
- The mock runs points on purchase campaigns; the contract carries all eight types (BACKLOG).
- The brand wallet is funded by bank transfer; the mock seeds its balance.

## Open issues
- None new.

## Next task
- Review U00-4h; then U00-4i campaign rewards and results.
