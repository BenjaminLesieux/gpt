# The product is called Orphée, down to its identifiers

The product was "Gitarpro", with `gpt` as its wordmark. It is now **Orphée**,
with a lyre for a mark. Nobody but its owner had installed it, so everything
moved at once: the name people read, the bundle identifier
(`com.orphee.companion`), the `orphee://` scheme, the `@orphee/*` packages, the
storage keys and the GitHub repository. After a first real release this would
strand installs. `gpt-core` became `score-core`, which says what it knows.

Identifiers are written `orphee`, without the accent.

## What still says Gitarpro

- **`companion@gitarpro.app`**, in `git.rs` and the hub's `history.ts`. Nothing
  writes it any more. It is matched against commits already in score histories,
  so that they read as having no author.
- **`migrate.rs`**, which moves the owner's data folder and keychain tokens on
  first launch. Delete it once their machines have run it.
- **`PLAN.md` and `SESSION_NOTES.md`**, which describe the retired `gpt` CLI.

## What it costs

- The scheme changed on both sides, so the hub and the companion have to be
  updated together.
- A 0.1.0 install is replaced by hand, not through the updater: quit and delete
  Gitarpro.app, then install Orphée.
- GitHub strips accents from release assets: the files are `Orphee_…`.
