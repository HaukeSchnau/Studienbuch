# Twelve previews at a time

Status: accepted 2026-12-24 (D135), supersedes the limit of six in [ADR 0007](0007-previews-on-srv-2-deployed-before-checks-finish.md) and [ADR 0033](0033-previews-are-best-effort.md)

From 10 to 12 December, 66 pull requests never got a preview because six were running. Hauke judges work on previews, so those merged without anyone having looked at them there. At most twelve previews now run on srv-2.

What twelve cost there, beside beta:

- **Connections.** srv-2 gives all databases 200, and its controller refuses a database past that. Beta reserves 40 and each preview 11, together 172. No other role on srv-2 has a limit. The earlier sum in `deploy/environments.ts` also held 40 for production, which gets a host of its own (D112).
- **Memory.** On 24 December six previews held 148 to 208 MiB each, with peaks from 168 to 245 MiB. Twelve like them hold about 2 GiB and peak below 3 GiB together. Their limits of 512 MiB allow 6 GiB on a host with 23 GiB.
- **The grant.** fleet grants Studienbuch 13 services and 7 GB of memory limits on srv-2, exactly beta and twelve previews. The two numbers change together, the grant first: past it the host refuses a new preview while its stack applies, and the run fails instead of skipping it, and the half-made stage counts as a running preview until its pull request closes. The stack can't skip there yet, because the host's refusal doesn't say apart that it is full and that a spec is wrong.
