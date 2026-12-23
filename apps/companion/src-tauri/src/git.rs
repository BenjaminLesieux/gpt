//! One bare repo per tracked file. Named versions live on branches under
//! `refs/heads`, silent auto-snapshots on `refs/snapshots`; the two histories
//! never meet.
//!
//! Git is storage only — nothing here understands a score. The tree always
//! holds a single blob under [`SCORE_ENTRY`], whatever the file is called on
//! disk, so renaming it doesn't churn the history.

use std::path::Path;

use git2::{Commit, Oid, Repository, Signature, Time};
use serde::Serialize;

use crate::config::{now_seconds, SnapshotPolicy};
use crate::error::{Error, Result};

pub const SCORE_ENTRY: &str = "score.gp";
/// Where a score's history starts. A new score has one line, and it is this.
pub const MAIN_BRANCH: &str = "main";
pub const SNAPSHOT_REF: &str = "refs/snapshots";

/// What every version was signed with before the companion had an account.
/// It names nobody, so it reads back as no author.
// The product's old name, kept: it is matched against commits already written.
const PLACEHOLDER_EMAIL: &str = "companion@gitarpro.app";
const BLOB_MODE: i32 = 0o100644;
const SECONDS_PER_DAY: i64 = 86_400;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum VersionKind {
    Named,
    Snapshot,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub id: String,
    pub message: String,
    /// Unix seconds.
    pub timestamp: i64,
    pub kind: VersionKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author_email: Option<String>,
}

impl Version {
    fn from_commit(commit: &Commit, kind: VersionKind) -> Self {
        Self {
            id: commit.id().to_string(),
            message: commit.message().unwrap_or_default().to_owned(),
            timestamp: commit.time().seconds(),
            kind,
            author_email: commit
                .author()
                .email()
                .ok()
                .filter(|email| *email != PLACEHOLDER_EMAIL)
                .map(str::to_owned),
        }
    }
}

pub fn open_or_init(dir: &Path) -> Result<Repository> {
    if dir.join("HEAD").exists() {
        return Ok(Repository::open_bare(dir)?);
    }
    std::fs::create_dir_all(dir)?;
    let repo = Repository::init_bare(dir)?;
    repo.set_head(&branch_ref(MAIN_BRANCH))?;
    Ok(repo)
}

pub fn branch_ref(branch: &str) -> String {
    format!("refs/heads/{branch}")
}

/// Signed as the account, dated now. Accounts have no display name, so the
/// email's local part stands in for one.
pub fn signature(email: &str) -> Result<Signature<'static>> {
    signature_at(email, now_seconds())
}

fn signature_at(email: &str, when: i64) -> Result<Signature<'static>> {
    let name = email.split('@').next().unwrap_or(email);
    Ok(Signature::new(name, email, &Time::new(when, 0))?)
}

/// `None` when the bytes already match the snapshot tip or `branch`'s tip —
/// nothing musically changed, so there is nothing to record.
pub fn commit_snapshot(
    repo: &Repository,
    branch: &str,
    bytes: &[u8],
    author: &Signature,
) -> Result<Option<Version>> {
    let blob = repo.blob(bytes)?;
    if score_of(repo, SNAPSHOT_REF)? == Some(blob)
        || score_of(repo, &branch_ref(branch))? == Some(blob)
    {
        return Ok(None);
    }
    let commit = write(repo, SNAPSHOT_REF, blob, "", author, None)?;
    Ok(Some(Version::from_commit(&commit, VersionKind::Snapshot)))
}

/// Whether these bytes are already the newest named version. Storage has no
/// opinion about that; the caller does (see `commands::commit_named`).
pub fn is_named_tip(repo: &Repository, branch: &str, bytes: &[u8]) -> Result<bool> {
    // Hashed, not written: a refused commit must not leave a loose object
    // behind, and scores run to hundreds of KB.
    let oid = Oid::hash_object(git2::ObjectType::Blob, bytes)?;
    Ok(score_of(repo, &branch_ref(branch))? == Some(oid))
}

/// Commits whatever it is handed, changed or not — the guard against naming a
/// version with nothing in it lives at the IPC surface.
pub fn commit_named(
    repo: &Repository,
    branch: &str,
    bytes: &[u8],
    message: &str,
    author: &Signature,
) -> Result<Version> {
    let blob = repo.blob(bytes)?;
    let commit = write(repo, &branch_ref(branch), blob, message, author, None)?;
    Ok(Version::from_commit(&commit, VersionKind::Named))
}

/// A named version that also descends from `merged`. The branch's own tip
/// stays the first parent, which is the line [`list`] follows.
pub fn commit_merge(
    repo: &Repository,
    branch: &str,
    merged: Oid,
    bytes: &[u8],
    message: &str,
    author: &Signature,
) -> Result<Version> {
    let blob = repo.blob(bytes)?;
    let merged = repo.find_commit(merged)?;
    let commit = write(
        repo,
        &branch_ref(branch),
        blob,
        message,
        author,
        Some(&merged),
    )?;
    Ok(Version::from_commit(&commit, VersionKind::Named))
}

pub fn version(repo: &Repository, id: Oid) -> Result<Version> {
    Ok(Version::from_commit(
        &repo.find_commit(id)?,
        VersionKind::Named,
    ))
}

/// Advances `branch` onto a commit that already has it as an ancestor.
///
/// The descendant check is storage declining to lose versions. A caller whose
/// arithmetic said "fast-forward" when it wasn't gets an error rather than a
/// silent rewrite of history someone may not have pushed anywhere yet.
pub fn fast_forward_named(repo: &Repository, branch: &str, onto: Oid) -> Result<Version> {
    let refname = branch_ref(branch);
    if let Some(current) = tip(repo, &refname)? {
        if current.id() != onto && !repo.graph_descendant_of(onto, current.id())? {
            return Err(Error::NotFastForward);
        }
    }
    repo.reference(&refname, onto, true, "fast-forward to the remote")?;
    Ok(Version::from_commit(
        &repo.find_commit(onto)?,
        VersionKind::Named,
    ))
}

pub fn list(repo: &Repository, refname: &str, limit: Option<usize>) -> Result<Vec<Version>> {
    let kind = if refname == SNAPSHOT_REF {
        VersionKind::Snapshot
    } else {
        VersionKind::Named
    };

    let Some(tip) = tip(repo, refname)? else {
        return Ok(Vec::new());
    };

    let mut versions = Vec::new();
    let mut current = Some(tip);
    while let Some(commit) = current {
        versions.push(Version::from_commit(&commit, kind));
        if limit.is_some_and(|max| versions.len() >= max) {
            break;
        }
        current = commit.parent(0).ok();
    }
    Ok(versions)
}

pub fn read_score(repo: &Repository, rev: &str) -> Result<Vec<u8>> {
    let commit = repo
        .revparse_single(rev)
        .and_then(|object| object.peel_to_commit())
        .map_err(|_| Error::UnknownVersion(rev.to_owned()))?;

    let entry = commit
        .tree()?
        .get_name(SCORE_ENTRY)
        .ok_or_else(|| Error::UnknownVersion(rev.to_owned()))?
        .id();

    Ok(repo.find_blob(entry)?.content().to_vec())
}

/// Drops snapshots outside the policy. Kept snapshots are rewritten (dropping
/// the tail orphans everything above it), so their ids change — callers must
/// re-list rather than hold on to one across a prune.
pub fn prune_snapshots(repo: &Repository, policy: SnapshotPolicy) -> Result<usize> {
    prune_snapshots_at(repo, policy, now_seconds())
}

fn prune_snapshots_at(repo: &Repository, policy: SnapshotPolicy, now: i64) -> Result<usize> {
    let Some(tip) = tip(repo, SNAPSHOT_REF)? else {
        return Ok(0);
    };

    let mut chain = vec![tip];
    while let Ok(parent) = chain[chain.len() - 1].parent(0) {
        chain.push(parent);
    }

    let cutoff = now - policy.keep_days * SECONDS_PER_DAY;
    let keep = chain
        .iter()
        .take(policy.keep_count)
        .take_while(|commit| commit.time().seconds() >= cutoff)
        .count()
        .max(1);

    if keep >= chain.len() {
        return Ok(0);
    }

    let mut parent: Option<Commit> = None;
    for commit in chain[..keep].iter().rev() {
        let parents: Vec<&Commit> = parent.iter().collect();
        let oid = repo.commit(
            None,
            &commit.author(),
            &commit.committer(),
            commit.message().unwrap_or_default(),
            &commit.tree()?,
            &parents,
        )?;
        parent = Some(repo.find_commit(oid)?);
    }

    if let Some(new_tip) = parent {
        repo.reference(SNAPSHOT_REF, new_tip.id(), true, "prune snapshots")?;
    }
    Ok(chain.len() - keep)
}

fn write<'repo>(
    repo: &'repo Repository,
    refname: &str,
    blob: Oid,
    message: &str,
    author: &Signature,
    merged: Option<&Commit>,
) -> Result<Commit<'repo>> {
    let mut builder = repo.treebuilder(None)?;
    builder.insert(SCORE_ENTRY, blob, BLOB_MODE)?;
    let tree = repo.find_tree(builder.write()?)?;

    let parent = tip(repo, refname)?;
    let parents: Vec<&Commit> = parent.iter().chain(merged).collect();

    let oid = repo.commit(Some(refname), author, author, message, &tree, &parents)?;
    Ok(repo.find_commit(oid)?)
}

fn tip<'repo>(repo: &'repo Repository, refname: &str) -> Result<Option<Commit<'repo>>> {
    match repo.find_reference(refname) {
        Ok(reference) => Ok(Some(reference.peel_to_commit()?)),
        // Unborn ref: nothing committed on this side yet.
        Err(err) if err.code() == git2::ErrorCode::NotFound => Ok(None),
        Err(err) => Err(err.into()),
    }
}

fn score_of(repo: &Repository, refname: &str) -> Result<Option<Oid>> {
    let Some(commit) = tip(repo, refname)? else {
        return Ok(None);
    };
    Ok(commit.tree()?.get_name(SCORE_ENTRY).map(|entry| entry.id()))
}

#[cfg(test)]
pub fn me() -> Signature<'static> {
    signature("sam.rivers@example.com").unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Not `main`, so nothing here passes by leaning on the default.
    const BRANCH: &str = "bass-line";

    fn at(when: i64) -> Signature<'static> {
        signature_at("sam.rivers@example.com", when).unwrap()
    }

    fn repo() -> (tempfile::TempDir, Repository) {
        let dir = tempfile::tempdir().unwrap();
        let repo = open_or_init(&dir.path().join("repo")).unwrap();
        (dir, repo)
    }

    #[test]
    fn named_versions_and_snapshots_are_signed_as_the_account() {
        let (_dir, repo) = repo();

        commit_snapshot(&repo, BRANCH, b"take one", &me()).unwrap();
        commit_named(&repo, BRANCH, b"take two", "Intro", &me()).unwrap();

        for refname in [SNAPSHOT_REF, &branch_ref(BRANCH)] {
            let author = tip(&repo, refname).unwrap().unwrap().author().to_owned();
            assert_eq!(author.email(), Ok("sam.rivers@example.com"));
            assert_eq!(author.name(), Ok("sam.rivers"));
            let version = &list(&repo, refname, None).unwrap()[0];
            assert_eq!(
                version.author_email.as_deref(),
                Some("sam.rivers@example.com")
            );
        }
    }

    #[test]
    fn the_placeholder_signature_reads_back_as_no_author() {
        let (_dir, repo) = repo();

        commit_named(
            &repo,
            BRANCH,
            b"riff",
            "Before sign-in",
            &signature(PLACEHOLDER_EMAIL).unwrap(),
        )
        .unwrap();

        assert_eq!(
            list(&repo, &branch_ref(BRANCH), None).unwrap()[0].author_email,
            None
        );
    }

    #[test]
    fn a_fresh_repo_has_no_history() {
        let (_dir, repo) = repo();
        assert!(list(&repo, &branch_ref(BRANCH), None).unwrap().is_empty());
        assert!(list(&repo, SNAPSHOT_REF, None).unwrap().is_empty());
    }

    #[test]
    fn snapshots_and_named_versions_are_separate_histories() {
        let (_dir, repo) = repo();

        commit_snapshot(&repo, BRANCH, b"take one", &me())
            .unwrap()
            .unwrap();
        commit_named(&repo, BRANCH, b"take two", "Intro reworked", &me()).unwrap();

        let named = list(&repo, &branch_ref(BRANCH), None).unwrap();
        let snapshots = list(&repo, SNAPSHOT_REF, None).unwrap();

        assert_eq!(named.len(), 1);
        assert_eq!(named[0].message, "Intro reworked");
        assert_eq!(named[0].kind, VersionKind::Named);
        assert_eq!(snapshots.len(), 1);
        assert_eq!(snapshots[0].kind, VersionKind::Snapshot);
    }

    #[test]
    fn branches_keep_separate_lines_of_versions() {
        let (_dir, repo) = repo();

        commit_named(&repo, MAIN_BRANCH, b"riff", "Intro", &me()).unwrap();
        commit_named(&repo, BRANCH, b"riff and bass", "Bass line", &me()).unwrap();

        assert_eq!(
            read_score(&repo, &branch_ref(MAIN_BRANCH)).unwrap(),
            b"riff"
        );
        assert_eq!(
            read_score(&repo, &branch_ref(BRANCH)).unwrap(),
            b"riff and bass"
        );
        assert!(is_named_tip(&repo, MAIN_BRANCH, b"riff").unwrap());
        assert!(!is_named_tip(&repo, BRANCH, b"riff").unwrap());
    }

    #[test]
    fn an_unchanged_save_makes_no_snapshot() {
        let (_dir, repo) = repo();

        assert!(commit_snapshot(&repo, BRANCH, b"riff", &me())
            .unwrap()
            .is_some());
        assert!(commit_snapshot(&repo, BRANCH, b"riff", &me())
            .unwrap()
            .is_none());
        assert!(commit_snapshot(&repo, BRANCH, b"riff II", &me())
            .unwrap()
            .is_some());

        assert_eq!(list(&repo, SNAPSHOT_REF, None).unwrap().len(), 2);
    }

    #[test]
    fn a_save_matching_the_named_tip_makes_no_snapshot() {
        let (_dir, repo) = repo();

        commit_named(&repo, BRANCH, b"riff", "Named", &me()).unwrap();

        assert!(commit_snapshot(&repo, BRANCH, b"riff", &me())
            .unwrap()
            .is_none());
    }

    #[test]
    fn a_named_version_is_recorded_even_without_changes() {
        let (_dir, repo) = repo();

        commit_named(&repo, BRANCH, b"riff", "First", &me()).unwrap();
        commit_named(
            &repo,
            BRANCH,
            b"riff",
            "Same bytes, still a milestone",
            &me(),
        )
        .unwrap();

        assert_eq!(list(&repo, &branch_ref(BRANCH), None).unwrap().len(), 2);
    }

    #[test]
    fn only_the_newest_named_version_reads_as_the_named_tip() {
        let (_dir, repo) = repo();

        assert!(!is_named_tip(&repo, BRANCH, b"riff").unwrap());

        commit_named(&repo, BRANCH, b"riff", "First", &me()).unwrap();
        assert!(is_named_tip(&repo, BRANCH, b"riff").unwrap());
        assert!(!is_named_tip(&repo, BRANCH, b"riff II").unwrap());

        // A snapshot on top leaves the named tip where it was.
        commit_snapshot(&repo, BRANCH, b"riff II", &me()).unwrap();
        assert!(is_named_tip(&repo, BRANCH, b"riff").unwrap());
    }

    #[test]
    fn hashing_a_score_that_is_never_committed_writes_nothing() {
        let (_dir, repo) = repo();

        is_named_tip(&repo, BRANCH, b"never committed").unwrap();

        let oid = Oid::hash_object(git2::ObjectType::Blob, b"never committed").unwrap();
        assert!(repo.find_blob(oid).is_err());
    }

    #[test]
    fn versions_come_back_newest_first_and_honour_the_limit() {
        let (_dir, repo) = repo();

        for take in 1..=3 {
            commit_named(
                &repo,
                BRANCH,
                format!("take {take}").as_bytes(),
                &format!("Take {take}"),
                &me(),
            )
            .unwrap();
        }

        let all = list(&repo, &branch_ref(BRANCH), None).unwrap();
        assert_eq!(
            all.iter().map(|v| v.message.as_str()).collect::<Vec<_>>(),
            ["Take 3", "Take 2", "Take 1"]
        );
        assert_eq!(list(&repo, &branch_ref(BRANCH), Some(2)).unwrap().len(), 2);
    }

    #[test]
    fn a_version_reads_back_byte_for_byte() {
        let (_dir, repo) = repo();

        let version = commit_named(&repo, BRANCH, b"riff bytes", "First", &me()).unwrap();
        commit_named(&repo, BRANCH, b"other bytes", "Second", &me()).unwrap();

        assert_eq!(read_score(&repo, &version.id).unwrap(), b"riff bytes");
        assert_eq!(
            read_score(&repo, &branch_ref(BRANCH)).unwrap(),
            b"other bytes"
        );
        assert!(matches!(
            read_score(&repo, "deadbeef"),
            Err(Error::UnknownVersion(_))
        ));
    }

    #[test]
    fn pruning_caps_the_snapshot_count() {
        let (_dir, repo) = repo();
        let now = 100 * SECONDS_PER_DAY;
        let policy = SnapshotPolicy {
            keep_days: 365,
            keep_count: 3,
        };

        for take in 0..6 {
            let minutes_ago = 6 - take;
            commit_snapshot(
                &repo,
                BRANCH,
                format!("take {take}").as_bytes(),
                &at(now - minutes_ago * 60),
            )
            .unwrap();
        }

        assert_eq!(prune_snapshots_at(&repo, policy, now).unwrap(), 3);

        let kept = list(&repo, SNAPSHOT_REF, None).unwrap();
        assert_eq!(kept.len(), 3);
        assert_eq!(read_score(&repo, &kept[0].id).unwrap(), b"take 5");
        assert_eq!(read_score(&repo, &kept[2].id).unwrap(), b"take 3");
    }

    #[test]
    fn pruning_drops_snapshots_past_the_age_limit() {
        let (_dir, repo) = repo();
        let now = 100 * SECONDS_PER_DAY;
        let policy = SnapshotPolicy {
            keep_days: 14,
            keep_count: 500,
        };

        for day in [60, 80, 95, 99] {
            commit_snapshot(
                &repo,
                BRANCH,
                format!("day {day}").as_bytes(),
                &at(day * SECONDS_PER_DAY),
            )
            .unwrap();
        }

        assert_eq!(prune_snapshots_at(&repo, policy, now).unwrap(), 2);

        let kept = list(&repo, SNAPSHOT_REF, None).unwrap();
        assert_eq!(kept.len(), 2);
        assert_eq!(read_score(&repo, &kept[0].id).unwrap(), b"day 99");
        assert_eq!(kept[0].timestamp, 99 * SECONDS_PER_DAY);
    }

    #[test]
    fn pruning_always_keeps_the_newest_snapshot() {
        let (_dir, repo) = repo();
        let policy = SnapshotPolicy {
            keep_days: 1,
            keep_count: 100,
        };

        commit_snapshot(&repo, BRANCH, b"ancient", &at(0)).unwrap();

        assert_eq!(
            prune_snapshots_at(&repo, policy, 10 * SECONDS_PER_DAY).unwrap(),
            0
        );
        assert_eq!(list(&repo, SNAPSHOT_REF, None).unwrap().len(), 1);
    }

    #[test]
    fn pruning_a_repo_within_policy_rewrites_nothing() {
        let (_dir, repo) = repo();
        let policy = SnapshotPolicy::default();

        commit_snapshot(&repo, BRANCH, b"one", &me()).unwrap();
        let before = list(&repo, SNAPSHOT_REF, None).unwrap();

        assert_eq!(prune_snapshots(&repo, policy).unwrap(), 0);
        assert_eq!(list(&repo, SNAPSHOT_REF, None).unwrap()[0].id, before[0].id);
    }

    #[test]
    fn a_fast_forward_moves_main_onto_a_later_version() {
        let (_dir, repo) = repo();

        commit_named(&repo, BRANCH, b"one", "One", &me()).unwrap();
        let second = commit_named(&repo, BRANCH, b"two", "Two", &me()).unwrap();
        let onto = Oid::from_str(&second.id).unwrap();

        // Already there: moving onto the current tip is a no-op, not a refusal.
        assert_eq!(
            fast_forward_named(&repo, BRANCH, onto).unwrap().message,
            "Two"
        );
        assert_eq!(read_score(&repo, &branch_ref(BRANCH)).unwrap(), b"two");
    }

    #[test]
    fn moving_main_somewhere_that_drops_versions_is_refused() {
        let (_dir, repo) = repo();

        let first = commit_named(&repo, BRANCH, b"one", "One", &me()).unwrap();
        commit_named(&repo, BRANCH, b"two", "Two", &me()).unwrap();

        // Backwards: "Two" is not an ancestor of "One", so this would lose it.
        let onto = Oid::from_str(&first.id).unwrap();
        assert!(matches!(
            fast_forward_named(&repo, BRANCH, onto),
            Err(Error::NotFastForward)
        ));
        assert_eq!(read_score(&repo, &branch_ref(BRANCH)).unwrap(), b"two");
    }

    #[test]
    fn a_repo_reopens_with_its_history() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("repo");

        let first = open_or_init(&path).unwrap();
        commit_named(&first, BRANCH, b"riff", "First", &me()).unwrap();
        drop(first);

        let reopened = open_or_init(&path).unwrap();
        assert_eq!(list(&reopened, &branch_ref(BRANCH), None).unwrap().len(), 1);
    }
}
