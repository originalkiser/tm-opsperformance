# Branches and production deployments

- Fetch the latest `main` from the repository remote and create a dedicated feature branch from it before starting development.
- Before publishing, verify the checked-out branch name, its upstream, and the destination remote's push URL. If the branch tracks `main` or an unexpected branch, correct the tracking configuration before publishing.
- Push development commits only to the remote feature branch with the same name. Specify the remote and destination branch explicitly when pushing, then verify that the local branch tracks that remote feature branch. Never push development commits directly to `main` or force-push `main`.
- Open a pull request targeting `main`. Require PR review and explicit user authorization to merge before allowing a production deployment through the existing integration.
- Never request Cloudflare credentials, tokens, or account access.

## Living user documentation

For every TM Ops feature PR, update the affected Administrator and Store Manager source materials under `documentation/tm-ops-user-guides/` alongside the application code. Follow the [documentation and release standards](documentation/tm-ops-user-guides/release-standards.md).

## DRB reporting source of truth

- Use the saved General Sales Report for completed DRB site performance. General Sales → ARM Plans Sold is the authoritative site membership-sales quantity and the source for the conversion sales numerator and sold P-Mix. Military and Best Fam 10 are Best plans.
- Use DRB membership transaction exports only for employee attribution. Never use their counts to substitute for, validate, or invalidate site performance. Differences in counts describe attribution coverage. Never create a transaction or require a reimport to force the counts to agree.
- Keep live Daily Logs, manual Budget Tracker inputs and historical finalized snapshots distinct from official completed-day site figures. Preserve employee attribution and source history.
