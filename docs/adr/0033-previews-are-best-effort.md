# Previews are best effort

Status: accepted 2026-12-10, amends [ADR 0007](0007-previews-on-srv-2-deployed-before-checks-finish.md)

At most six previews run on srv-2. ADR 0007 gave every PR one, so a seventh PR's `preview` failed, its run failed with it, and Calder didn't merge it. A rerun then lost the slot that freed up to a newer PR. On 10.12. that held five PRs for hours with every check green.

A preview is now best effort. When six run, the stack exits with the preview step's `skipCode`, Calder ends `preview` and `preview-url` as skipped with the stack's note naming the six, and the run passes. A PR whose changed files (Gitea's list against its merge base) include none the bundle or the stack reads, such as docs, tests, `.calder/` or agent files, gets no preview either. When Gitea can't say, the preview deploys. Whoever needs the preview of a skipped PR reruns `preview` once a slot frees. Since 25.12. a skipped preview no longer skips `e2e`, which starts the bundle in its own step.

`preview` never waits for a slot inside its step: it runs in one of srv-2's two controller task slots, which the deploys share.
