# Fixtures

The data the tests of this repo run on: an invented owner, invented people, hosts and projects, never a real name,
machine, path, address or key. The files here are on the engine side of `boundary.yaml`: they may be published one
day as they are, and `brain check` refuses a private term, a secret, an e-mail address or a home folder in them from
the first commit.

- `export/radar/`: `follows.json` and `history.json` as `pnpm export -- --out` writes them for the invented user of
  `tests/export-world.ts` (format `radar-github-export/1`), which `tests/restore.test.ts` checks the export still
  writes, then restores (wi-radar-github-import, `src/export/restore.ts`). The summary `README.md` the export writes
  beside them is left out: the restore does not read it.
