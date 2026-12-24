# GitHub's answers

What GitHub's REST API answers in the cases the export handles, the bodies as GitHub sends them (their messages and
documentation links), for `tests/fake-github.ts`, which `tests/github-export.test.ts` runs against
`src/export/github.ts` (wi-radar-github-link) and `tests/restore.test.ts` against `src/export/restore.ts`
(wi-radar-github-import: the contents API's reads and a blob for a file over 1 MB). The repos and owners in the tests
are invented.

- `empty-repo.json`: 409 on `GET /repos/{o}/{r}/git/ref/heads/{branch}` while the repo has no commit
- `bad-credentials.json`: 401 for an expired or revoked token
- `forbidden.json`: 403 for a token without Contents: write on the repo
- `not-found.json`: 404 for a repo, a branch or a ref the token cannot see, and for a file the branch does not have
