//! One-time move from the app's old name, Gitarpro, to Orphée.
//!
//! The bundle identifier names both the data folder and the keychain service,
//! so without this a renamed build opens on nothing tracked.
// ponytail: delete once the owner's machines have launched an Orphée build.

use std::path::Path;

use crate::config::{Config, CONFIG_FILE};
use crate::error::Result;
use crate::secrets;

pub const OLD_IDENTIFIER: &str = "com.gitarpro.companion";

/// Takes over the old folder and its tokens. A token that cannot be moved
/// stays where it was and is only reported: the scores matter more.
pub fn run(data_dir: &Path) -> Result<()> {
    if !move_data(&data_dir.with_file_name(OLD_IDENTIFIER), data_dir)? {
        return Ok(());
    }
    let config = Config::load(&data_dir.join(CONFIG_FILE))?;
    let files = config.tracked_files.iter().map(|file| file.id.as_str());
    for id in files.chain([secrets::ACCOUNT]) {
        if let Err(err) = secrets::take_over(OLD_IDENTIFIER, id) {
            eprintln!("[orphee] could not move the token for {id}: {err}");
        }
    }
    Ok(())
}

/// Whether anything moved. Never over a folder that already has a config.
fn move_data(old: &Path, new: &Path) -> Result<bool> {
    if new.join(CONFIG_FILE).exists() || !old.join(CONFIG_FILE).exists() {
        return Ok(false);
    }
    if new.exists() {
        // Only succeeds when empty, which is the only time it is safe to.
        std::fs::remove_dir(new)?;
    }
    std::fs::rename(old, new)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(root: &Path, name: &str, config: Option<&str>) -> std::path::PathBuf {
        let dir = root.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        if let Some(config) = config {
            std::fs::write(dir.join(CONFIG_FILE), config).unwrap();
        }
        dir
    }

    #[test]
    fn the_old_folder_moves_once() {
        let root = tempfile::tempdir().unwrap();
        let old = folder(root.path(), "old", Some("theirs"));
        let new = folder(root.path(), "new", None);

        assert!(move_data(&old, &new).unwrap());
        assert_eq!(
            std::fs::read_to_string(new.join(CONFIG_FILE)).unwrap(),
            "theirs"
        );
        assert!(!old.exists());
        assert!(!move_data(&old, &new).unwrap());
    }

    #[test]
    fn a_folder_already_in_use_is_never_replaced() {
        let root = tempfile::tempdir().unwrap();
        let old = folder(root.path(), "old", Some("old"));
        let new = folder(root.path(), "new", Some("new"));

        assert!(!move_data(&old, &new).unwrap());
        assert_eq!(
            std::fs::read_to_string(new.join(CONFIG_FILE)).unwrap(),
            "new"
        );
        assert!(old.exists());
    }
}
