# Browser automation for Group posting

Meta removed the Groups API (including `publish_to_groups`) in Graph API v19 and from all versions on 22 April 2024, and Meta Business Suite cannot publish into joined Groups, so no official API can create Group Posts. We publish them by driving the user's own logged-in Chrome session via browser automation, accepting the ToS and account-restriction risk, mitigated by randomized 120–300s delays, soft daily limits, stop on checkpoint/block, stop after 2 consecutive failures, and no auto-retry.

## Considered Options

- **Official Graph API**: not possible; Groups API was removed in 2024.
- **Manual posting / Buffer notification publishing**: rejected; still manual, does not meet the goal of avoiding manual work.
- **Browser automation via the user's session**: chosen, with the risk explicitly accepted by the user.
