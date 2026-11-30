# Repository access for external builders

This document explains how an external model or agent reads the source oracle and the
specification package that live in the private GitHub repository
`AHMEDSAAD10/tv-app-mirror-2026-11-30`.

## The two repositories

| Repository | Contents | Use it for |
|---|---|---|
| `AHMEDSAAD10/tv-app-mirror-2026-11-30` | The 2026-11-30 snapshot as a single commit | The oracle a builder clones |
| `AHMEDSAAD10/tv-cloud` | Same tree, with the earlier commit as parent | History and diffs against the first import |

Both are private. Both hold the same file set. The snapshot repository is the one to give
a builder, because its single commit is the exact tree under test.

## Decision: keep both repositories private

They must stay private.

Two reasons:

1. They contain roughly 92 MB of minified TradingView bundles and about 13 MB of their
   terminal code, none of which is ours to redistribute. A public repository is a
   takedown and account risk.
2. They contain chart and layout data under `data/`. The SQLite databases, the WAL files
   and the backups are excluded by `.gitignore` and must never be added.

A private repository does not block any capable model or agent. It only requires that
the consumer authenticate. Almost every tool that can clone a public repository can
also clone a private one when given a token.

## Ways to grant read access

Choose one mechanism per consumer.

| Mechanism | When to use it | Scope |
|---|---|---|
| Fine-grained personal access token | A model, agent or service that clones over HTTPS | One repository, read-only, dated expiry |
| Collaborator invite | A person with a GitHub account | Read access to the repository |
| Deploy key (SSH) | A build machine that should never hold an account token | One repository, read-only |

### Fine-grained token, step by step

1. Open `https://github.com/settings/personal-access-tokens/new`.
2. Repository access: **Only select repositories**, then
   `AHMEDSAAD10/tv-app-mirror-2026-11-30`. Add `AHMEDSAAD10/tv-cloud` only if that
   consumer also needs the history.
3. Permissions: **Contents = Read-only** and **Metadata = Read-only**. Grant nothing else.
4. Expiration: **30 days**. Do not choose "No expiration".
5. Generate the token and copy it once. Store it in the consumer's secret store. Never
   paste it into a prompt, a chat message or a committed file.

The clone forms the consumer can use:

```bash
# HTTPS with the token inline (preferred for one-shot CI or agent clones)
git clone https://<TOKEN>@github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30.git

# Shallow clone when only the current tree is needed
git clone --depth 1 https://<TOKEN>@github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30.git

# GitHub CLI, when the token is already exported as GH_TOKEN
gh repo clone AHMEDSAAD10/tv-app-mirror-2026-11-30 -- --depth 1
```

A consumer that accepts a repository URL plus a username and token uses the same form:

```
URL:      https://github.com/AHMEDSAAD10/tv-app-mirror-2026-11-30.git
Username: AHMEDSAAD10
Password: <TOKEN>
```

### Deploy key, for a build machine

1. On the target machine run `ssh-keygen -t ed25519 -C tv-mirror-read`.
2. In the repository open **Settings → Deploy keys → Add deploy key**.
3. Paste the public key. Leave **Allow write access** unchecked.
4. Clone with `git clone git@github.com:AHMEDSAAD10/tv-app-mirror-2026-11-30.git`.

## What the repositories contain and what they exclude

Included: the mirror server and its rewrite layer, the in-page engine, the Pine engine
and its corpus, the data stores, the tests, the tools, the specification package and
the fixtures.

Excluded by `.gitignore` and by `.git/info/exclude`:

- `data/*.db`, `data/*.db-wal`, `data/*.db-shm`: the SQLite database with the user row
  and its password hash.
- `backups/`, `data/backup-import-*/`: imported database copies.
- `*.log`, `_probe.mp4`, `*.mp4`, `node_modules/`, `tmp-*`, `*.tarball.tgz`.
- `*.bak`, `*.bak-*`, `data/*.bak-test`: scratch copies.

## What a consumer should read first

1. `docs/superpowers/BUILDER-HANDOFF.md` — the entry document and the read order.
2. `docs/superpowers/specs/2026-12-03-builder-answers.md` — normative rulings.
3. `docs/superpowers/specs/2026-11-30-build-brief.md` — the authoritative build spec.
4. `docs/superpowers/package/BUILD-PACKAGE.md` — the whole package as one file.
5. `REPO-ACCESS.md` — this file, for clone and token mechanics.

## Rotation and revocation

Revoke a token in `https://github.com/settings/personal-access-tokens`. Revoke a deploy
key under **Settings → Deploy keys** in the repository. Because tokens are scoped to one
repository and carry an expiry date, revoking one consumer does not disturb the others.