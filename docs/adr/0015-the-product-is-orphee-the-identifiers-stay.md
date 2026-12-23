# The product is called Orphée; its identifiers stay as they were

The product was "Gitarpro", with `gpt` as its wordmark. It is now **Orphée**,
with a lyre for a mark. Everything a person reads says Orphée. Lowercase
`gitarpro` and `gpt` survive as identifiers, on purpose:

- **`com.gitarpro.companion`**: the bundle identifier names the app data folder
  and the keychain service. Changing it orphans every tracked score and token.
- **`gitarpro://`**: hubs and companions update separately, and a link in one
  scheme does not open an app registered for the other.
- **`companion@gitarpro.app`**: how commits made before sign-in are recognised
  in history that already exists.
- **The GitHub repository**: installed builds read their update feed from its
  URL (ADR 0014).
- **`@gpt/*` packages, the crate name, storage keys**: nobody sees them.

## What it costs

- An existing Mac install updates in place and stays `Gitarpro.app` on disk
  until it is reinstalled.
- On Windows the installer keys its folder on the product name, so updating
  from 0.1.0 leaves the old Gitarpro entry to uninstall by hand. Decline its
  offer to delete the app data: both share the same folder.
- GitHub strips accents from release assets: the files are `Orphee_…`.
