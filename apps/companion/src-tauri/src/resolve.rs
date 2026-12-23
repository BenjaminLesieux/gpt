//! A branch and main that both changed the same bars.
//!
//! Nothing here understands a score: the window merges, and this hands it the
//! versions to merge and commits what it made of them. See ADR 0015.

use std::collections::BTreeMap;
use std::path::PathBuf;

use git2::{Oid, Repository};
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::git::{self, Version, MAIN_BRANCH};
use crate::normalize::{is_intact, normalize_gp};
use crate::remote::{self, remote_ref, SyncState};
use crate::state::AppState;

const SIDECAR: &str = "gitarpro-choices.json";

/// `ours` is main's side, as in the merge.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Ours,
    Theirs,
}

pub type Choices = BTreeMap<String, Side>;

#[derive(Debug, Serialize, Deserialize)]
struct Sidecar {
    song: String,
    branch: String,
    choices: Choices,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sides {
    /// The version both sides started from.
    pub base: String,
    /// Main's newest version, as of the last fetch.
    pub song: Version,
    pub branch: Version,
    /// What was already chosen between exactly these two versions.
    pub choices: Choices,
}

/// The three versions a merge of the current branch needs, read without the
/// network. `None` when main holds nothing the branch lacks, and when the
/// branch has to be pulled first.
pub fn sides(state: &AppState, id: &str) -> Result<Option<Sides>> {
    let file = state.tracked(id)?;
    if file.branch == MAIN_BRANCH {
        return Ok(None);
    }
    let repo = state.open_repo(&file.id)?;
    if matches!(
        remote::compare(&repo, &file.branch, file.remote.as_ref())?,
        SyncState::Unconfigured | SyncState::Behind { .. } | SyncState::Diverged { .. }
    ) {
        return Ok(None);
    }

    let (Some(song), Some(branch)) = tips(&repo, &file.branch) else {
        return Ok(None);
    };
    let Ok(base) = repo.merge_base(song, branch) else {
        return Ok(None);
    };
    if base == song || base == branch {
        return Ok(None);
    }

    Ok(Some(Sides {
        base: base.to_string(),
        choices: read(state, &file.id)
            .filter(|kept| kept.song == song.to_string() && kept.branch == branch.to_string())
            .map(|kept| kept.choices)
            .unwrap_or_default(),
        song: git::version(&repo, song)?,
        branch: git::version(&repo, branch)?,
    }))
}

pub fn save_choices(
    state: &AppState,
    id: &str,
    song: String,
    branch: String,
    choices: Choices,
) -> Result<()> {
    let file = state.tracked(id)?;
    state.open_repo(&file.id)?;
    let sidecar = Sidecar {
        song,
        branch,
        choices,
    };
    // Written aside and renamed: a crash mid-write must not cost the choices
    // already on disk.
    let path = sidecar_path(state, &file.id);
    let partial = path.with_extension("partial");
    std::fs::write(&partial, serde_json::to_vec(&sidecar)?)?;
    std::fs::rename(partial, path)?;
    Ok(())
}

/// Makes `bytes` the branch's newest version, with main as its second parent.
/// Returns the safety snapshot of what was on disk, if one was needed.
pub fn commit(
    state: &AppState,
    id: &str,
    song: &str,
    branch: &str,
    bytes: &[u8],
    message: &str,
) -> Result<Option<Version>> {
    let file = state.tracked(id)?;
    let author = state.signature()?;
    let repo = state.open_repo(&file.id)?;

    let decided = (Oid::from_str(song).ok(), Oid::from_str(branch).ok());
    if decided.0.is_none() || decided != tips(&repo, &file.branch) {
        return Err(Error::SidesMoved(file.name));
    }
    if bytes.is_empty() || !is_intact(bytes) {
        return Err(Error::UnreadableMerge);
    }

    let merged = normalize_gp(bytes);
    let safety = match std::fs::read(&file.path) {
        Ok(current) => git::commit_snapshot(&repo, &file.branch, &normalize_gp(&current), &author)?,
        Err(_) => None,
    };

    // Ref before disk, unlike a pull: the music exists nowhere but in `bytes`,
    // so it is kept in the history before anything on disk is replaced.
    git::commit_merge(
        &repo,
        &file.branch,
        Oid::from_str(song)?,
        &merged,
        message,
        &author,
    )?;
    let _ = std::fs::remove_file(sidecar_path(state, &file.id));
    std::fs::write(&file.path, &merged)?;

    state.set_active(&file.id);
    state.pushes.enqueue(&file.id);
    Ok(safety)
}

fn tips(repo: &Repository, branch: &str) -> (Option<Oid>, Option<Oid>) {
    (
        repo.refname_to_id(&remote_ref(MAIN_BRANCH)).ok(),
        repo.refname_to_id(&git::branch_ref(branch)).ok(),
    )
}

fn sidecar_path(state: &AppState, id: &str) -> PathBuf {
    state.repo_dir(id).join(SIDECAR)
}

/// Missing and unreadable are the same answer: nothing chosen yet.
fn read(state: &AppState, id: &str) -> Option<Sidecar> {
    serde_json::from_slice(&std::fs::read(sidecar_path(state, id)).ok()?).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::{Account, Remote, RemoteAuth, TrackedFile};
    use crate::git::{branch_ref, SNAPSHOT_REF};

    const BRANCH: &str = "bass-line";

    struct Fixture {
        dir: tempfile::TempDir,
        state: AppState,
        id: String,
        score: PathBuf,
        remote: Remote,
    }

    /// `Intro` on main, then one version on each side of it, both fetched.
    fn fixture() -> Fixture {
        let dir = tempfile::tempdir().unwrap();
        let score = dir.path().join("riff.gp");
        std::fs::write(&score, b"branch riff").unwrap();
        let remote_path = dir.path().join("remote");
        git::open_or_init(&remote_path).unwrap();
        let remote = Remote {
            url: remote_path.to_string_lossy().into_owned(),
            auth: RemoteAuth::None,
        };

        let state = AppState::load(dir.path().join("data")).unwrap();
        let file = TrackedFile {
            remote: Some(remote.clone()),
            branch: BRANCH.to_owned(),
            ..TrackedFile::new(score.clone())
        };
        let id = file.id.clone();
        state
            .update(|config| {
                config.tracked_files.push(file);
                config.account = Some(Account {
                    hub: "https://hub.example.com".to_owned(),
                    email: "sam.rivers@example.com".to_owned(),
                });
                Ok(())
            })
            .unwrap();

        let repo = state.open_repo(&id).unwrap();
        let intro = git::commit_named(&repo, MAIN_BRANCH, b"riff", "Intro", &git::me()).unwrap();
        let intro = Oid::from_str(&intro.id).unwrap();
        repo.reference(&branch_ref(BRANCH), intro, true, "")
            .unwrap();
        git::commit_named(&repo, BRANCH, b"branch riff", "Bass line", &git::me()).unwrap();

        let f = Fixture {
            dir,
            state,
            id,
            score,
            remote,
        };
        f.main_moves(b"song riff");
        f
    }

    impl Fixture {
        fn repo(&self) -> Repository {
            self.state.open_repo(&self.id).unwrap()
        }

        fn main_moves(&self, bytes: &[u8]) {
            let repo = self.repo();
            git::commit_named(&repo, MAIN_BRANCH, bytes, "New verse", &git::me()).unwrap();
            remote::push(&repo, MAIN_BRANCH, &self.remote, None).unwrap();
            remote::fetch(&repo, &self.remote, None).unwrap();
        }

        fn sides(&self) -> Option<Sides> {
            sides(&self.state, &self.id).unwrap()
        }

        fn choose(&self, sides: &Sides) {
            let choices = Choices::from([("track:0:bar:18".to_owned(), Side::Theirs)]);
            let (song, branch) = (sides.song.id.clone(), sides.branch.id.clone());
            save_choices(&self.state, &self.id, song, branch, choices).unwrap();
        }

        fn commit(&self, sides: &Sides) -> Result<Option<Version>> {
            let (song, branch) = (&sides.song.id, &sides.branch.id);
            commit(
                &self.state,
                &self.id,
                song,
                branch,
                b"both riffs",
                "Combined",
            )
        }
    }

    #[test]
    fn both_sides_are_read_from_where_they_parted() {
        let f = fixture();
        let sides = f.sides().unwrap();

        let read = |rev: &str| git::read_score(&f.repo(), rev).unwrap();
        assert_eq!(read(&sides.base), b"riff");
        assert_eq!(read(&sides.song.id), b"song riff");
        assert_eq!(read(&sides.branch.id), b"branch riff");
        assert!(sides.choices.is_empty());
    }

    #[test]
    fn choices_outlive_the_app() {
        let f = fixture();
        f.choose(&f.sides().unwrap());

        let reopened = AppState::load(f.dir.path().join("data")).unwrap();
        let sides = sides(&reopened, &f.id).unwrap().unwrap();
        assert_eq!(sides.choices["track:0:bar:18"], Side::Theirs);
    }

    #[test]
    fn choices_are_dropped_once_a_side_moves() {
        let f = fixture();
        f.choose(&f.sides().unwrap());
        f.main_moves(b"another verse");
        assert!(f.sides().unwrap().choices.is_empty());
    }

    #[test]
    fn a_resolution_leaves_main_an_ancestor_so_landing_is_a_fast_forward() {
        let f = fixture();
        let before = f.sides().unwrap();
        f.choose(&before);

        assert!(f.commit(&before).unwrap().is_none());

        let repo = f.repo();
        let tip = repo.refname_to_id(&branch_ref(BRANCH)).unwrap();
        let parents: Vec<String> = repo
            .find_commit(tip)
            .unwrap()
            .parent_ids()
            .map(|id| id.to_string())
            .collect();
        assert_eq!(parents, [before.branch.id, before.song.id.clone()]);
        let song = Oid::from_str(&before.song.id).unwrap();
        assert_eq!(repo.merge_base(tip, song).unwrap(), song);

        assert_eq!(std::fs::read(&f.score).unwrap(), b"both riffs");
        assert!(f.sides().is_none());
        assert!(read(&f.state, &f.id).is_none());
        // And the hub takes it: an ordinary push, not a forced one.
        remote::push(&repo, BRANCH, &f.remote, None).unwrap();
    }

    #[test]
    fn unnamed_work_on_disk_is_snapshotted_before_it_is_replaced() {
        let f = fixture();
        std::fs::write(&f.score, b"unnamed idea").unwrap();

        let safety = f.commit(&f.sides().unwrap()).unwrap().unwrap();

        assert_eq!(
            git::read_score(&f.repo(), &safety.id).unwrap(),
            b"unnamed idea"
        );
        assert_eq!(git::list(&f.repo(), SNAPSHOT_REF, None).unwrap().len(), 1);
    }

    #[test]
    fn a_side_that_moved_is_refused_and_nothing_is_written() {
        let f = fixture();
        let stale = f.sides().unwrap();
        f.main_moves(b"another verse");

        assert!(matches!(f.commit(&stale), Err(Error::SidesMoved(_))));
        assert_eq!(std::fs::read(&f.score).unwrap(), b"branch riff");
        assert_eq!(f.sides().unwrap().branch.id, stale.branch.id);
    }

    #[test]
    fn there_is_nothing_to_combine_on_main() {
        let f = fixture();
        f.state
            .update(|config| {
                config.tracked_files[0].branch = MAIN_BRANCH.to_owned();
                Ok(())
            })
            .unwrap();
        assert!(f.sides().is_none());
    }
}
