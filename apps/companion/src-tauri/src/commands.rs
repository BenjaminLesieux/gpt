//! The IPC surface. Typed mirrors live in `src/lib/ipc.ts`.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::adopt;
use crate::auth::{self, AuthState};
use crate::branch;
use crate::config::{is_guitar_pro_file, Remote, RemoteAuth, TrackedFile, GP_EXTENSIONS};
use crate::error::{Error, Result};
use crate::events;
use crate::git::{self, Version, SNAPSHOT_REF};
use crate::hub;
use crate::normalize::normalize_gp;
use crate::pull::{self, Pulled};
use crate::push::PushStatus;
use crate::remote::{self, SyncState};
use crate::resolve::{self, Choices, Sides};
use crate::secrets;
use crate::state::{AppState, Binding};

#[tauri::command]
pub fn list_tracked_files(state: State<'_, AppState>) -> Vec<TrackedFile> {
    state.config().tracked_files.clone()
}

#[tauri::command]
pub fn track_file(
    app: AppHandle,
    state: State<'_, AppState>,
    path: PathBuf,
) -> Result<TrackedFile> {
    track(&app, &state, path)
}

/// Opens the native picker and tracks what comes back. `None` means the user
/// cancelled — not an error the UI should report.
#[tauri::command]
pub async fn pick_and_track_file(app: AppHandle) -> Result<Option<TrackedFile>> {
    let picked = {
        // The picker takes focus; without this the panel would dismiss itself
        // the moment the dialog opens.
        let _hold = crate::panel::hold();
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        app.dialog()
            .file()
            .add_filter("Guitar Pro", &GP_EXTENSIONS)
            .pick_file(move |picked| {
                // Capacity 1 and a single send: this can never be full.
                let _ = sender.try_send(picked);
            });
        receiver.recv().await.flatten()
    };
    crate::panel::focus(&app);

    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|err| Error::NotAFile(err.to_string()))?;

    track(&app, &app.state::<AppState>(), path).map(Some)
}

/// Adds the file to the config, gives it a repo, and seeds that repo with the
/// score as it stands — so the first Guitar Pro save already has a baseline to
/// diff against.
fn track(app: &AppHandle, state: &AppState, path: PathBuf) -> Result<TrackedFile> {
    let author = state.signature()?;
    let path = dunce::canonicalize(path)?;
    if !path.is_file() {
        return Err(Error::NotAFile(path.display().to_string()));
    }
    if !is_guitar_pro_file(&path) {
        return Err(Error::UnsupportedExtension(path.display().to_string()));
    }

    let file = state.update(|config| match config.find_by_path(&path) {
        Some(existing) => Err(Error::AlreadyTracked(existing.name.clone())),
        None => {
            let file = TrackedFile::new(path);
            config.tracked_files.push(file.clone());
            Ok(file)
        }
    })?;

    let repo = state.open_repo(&file.id)?;
    git::commit_snapshot(
        &repo,
        &file.branch,
        &normalize_gp(&std::fs::read(&file.path)?),
        &author,
    )?;

    state.set_active(&file.id);
    state.watch()?;
    events::tracked_files_changed(app, state.config().tracked_files.clone());
    Ok(file)
}

/// The repo under `repos/<id>/` is left alone — re-tracking the same file
/// finds its history again.
#[tauri::command]
pub fn untrack_file(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<()> {
    state.update(|config| {
        let before = config.tracked_files.len();
        config.tracked_files.retain(|file| file.id != id);
        if config.tracked_files.len() == before {
            return Err(Error::UnknownFile(id.clone()));
        }
        Ok(())
    })?;

    state.clear_active(&id);
    state.watch()?;
    events::tracked_files_changed(&app, state.config().tracked_files.clone());
    Ok(())
}

#[tauri::command]
pub fn get_active_file(state: State<'_, AppState>) -> Option<TrackedFile> {
    state.active().and_then(|id| state.tracked(&id).ok())
}

/// The panel's file switcher. Opening the panel adopts whatever Guitar Pro has
/// in front, and saves move the active file too; this is the manual override
/// for when neither found the right score.
#[tauri::command]
pub fn set_active_file(state: State<'_, AppState>, id: String) -> Result<TrackedFile> {
    let file = state.tracked(&id)?;
    state.set_active(&file.id);
    Ok(file)
}

/// A named version can only record a save that actually happened: naming a
/// file whose bytes are already its newest version is how a change made to one
/// score ends up filed under another.
#[tauri::command]
pub fn commit_named(state: State<'_, AppState>, id: String, message: String) -> Result<Version> {
    let file = state.tracked(&id)?;
    let bytes = normalize_gp(&std::fs::read(&file.path)?);
    let repo = state.open_repo(&file.id)?;

    if git::is_named_tip(&repo, &file.branch, &bytes)? {
        return Err(Error::NothingToName(file.name));
    }

    let version = git::commit_named(&repo, &file.branch, &bytes, &message, &state.signature()?)?;
    state.set_active(&file.id);
    // Queued, not sent. The version is already safe on disk, and nothing about
    // the network is allowed to reach back and spoil that.
    state.pushes.enqueue(&file.id);
    Ok(version)
}

/// What `commit_named` would decide, so the panel can say so before the user
/// has typed anything.
#[tauri::command]
pub fn has_pending_change(state: State<'_, AppState>, id: String) -> Result<bool> {
    let file = state.tracked(&id)?;
    let bytes = normalize_gp(&std::fs::read(&file.path)?);
    Ok(!git::is_named_tip(
        &state.open_repo(&file.id)?,
        &file.branch,
        &bytes,
    )?)
}

#[tauri::command]
pub fn list_versions(
    state: State<'_, AppState>,
    id: String,
    limit: Option<usize>,
) -> Result<Vec<Version>> {
    let file = state.tracked(&id)?;
    git::list(
        &state.open_repo(&file.id)?,
        &git::branch_ref(&file.branch),
        limit,
    )
}

/// Every branch this score has here or on its remote, as of the last fetch.
#[tauri::command]
pub fn list_branches(state: State<'_, AppState>, id: String) -> Result<Vec<String>> {
    branch::list(&state, &id)
}

/// Moves the score onto another branch, starting it if it is new. Returns the
/// safety snapshot taken before the file on disk was replaced, if one was.
#[tauri::command]
pub fn switch_branch(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    branch: String,
) -> Result<Option<Version>> {
    let safety = branch::switch(&state, &id, branch.trim())?;
    events::tracked_files_changed(&app, state.config().tracked_files.clone());
    Ok(safety)
}

#[tauri::command]
pub fn list_snapshots(
    state: State<'_, AppState>,
    id: String,
    limit: Option<usize>,
) -> Result<Vec<Version>> {
    git::list(
        &state.open_repo(&state.tracked(&id)?.id)?,
        SNAPSHOT_REF,
        limit,
    )
}

/// Raw bytes, not a JSON byte array — scores run to hundreds of KB.
#[tauri::command]
pub fn get_version_blob(
    state: State<'_, AppState>,
    id: String,
    rev: String,
) -> Result<tauri::ipc::Response> {
    let repo = state.open_repo(&state.tracked(&id)?.id)?;
    Ok(tauri::ipc::Response::new(git::read_score(&repo, &rev)?))
}

/// Returns the safety snapshot taken before overwriting, if one was needed.
#[tauri::command]
pub fn restore_version(
    state: State<'_, AppState>,
    id: String,
    rev: String,
) -> Result<Option<Version>> {
    let file = state.tracked(&id)?;
    let repo = state.open_repo(&file.id)?;
    let author = state.signature()?;

    // Read first: an unknown rev must not touch the file on disk.
    let restored = git::read_score(&repo, &rev)?;

    let safety = match std::fs::read(&file.path) {
        Ok(current) => git::commit_snapshot(&repo, &file.branch, &normalize_gp(&current), &author)?,
        // File gone — restoring is the recovery, nothing to preserve.
        Err(_) => None,
    };

    std::fs::write(&file.path, &restored)?;
    state.set_active(&file.id);
    Ok(safety)
}

/// `url: None` clears the remote, token included. A `None` token with a URL
/// leaves whatever is already in the keychain alone, so the URL can be
/// corrected without retyping the secret.
#[tauri::command]
pub fn set_remote(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    url: Option<String>,
    auth: Option<RemoteAuth>,
    token: Option<String>,
) -> Result<()> {
    // Nothing exists yet to hold a token for.
    state.tracked(&id)?;

    let Some(url) = url else {
        state.update(|config| {
            let file = config
                .find_mut(&id)
                .ok_or_else(|| Error::UnknownFile(id.clone()))?;
            file.remote = None;
            Ok(())
        })?;
        // Anything queued was queued for a remote that no longer exists.
        state.pushes.forget(&id);
        secrets::clear(&id)?;
        events::tracked_files_changed(&app, state.config().tracked_files.clone());
        return Ok(());
    };

    // Secret first: a descriptor persisted against a token that failed to
    // store would describe an authentication that cannot happen.
    if let Some(token) = token {
        secrets::store(&id, &token)?;
    }

    state.update(|config| {
        let file = config
            .find_mut(&id)
            .ok_or_else(|| Error::UnknownFile(id.clone()))?;
        file.remote = Some(Remote {
            url,
            auth: auth.unwrap_or_default(),
        });
        Ok(())
    })?;

    // A score pointed at a remote for the first time already has a history;
    // waiting for the next commit to send it would be an odd first impression.
    state.pushes.enqueue(&id);
    events::tracked_files_changed(&app, state.config().tracked_files.clone());
    Ok(())
}

/// A file with no remote reads as unconfigured whatever the queue remembers —
/// clearing a remote should not leave its last failure on display.
#[tauri::command]
pub fn push_status(state: State<'_, AppState>, id: String) -> Result<PushStatus> {
    let file = state.tracked(&id)?;
    if file.remote.is_none() {
        return Ok(PushStatus::unconfigured());
    }
    Ok(state.pushes.status(&id).unwrap_or_else(PushStatus::idle))
}

/// Where this score stands against its remote, as of the last fetch. No
/// network, so the UI can ask whenever it repaints.
#[tauri::command]
pub fn sync_state(state: State<'_, AppState>, id: String) -> Result<SyncState> {
    let file = state.tracked(&id)?;
    let repo = state.open_repo(&file.id)?;
    remote::compare(&repo, &file.branch, file.remote.as_ref())
}

/// Asks the remote what it has, then answers the same question as
/// [`sync_state`] with the fresh knowledge.
///
/// `async` plus `spawn_blocking` on purpose: a plain command runs on the main
/// thread, and this one waits on a server. Nothing it touches is written to
/// the score — a fetch only moves our mirror of the remote's history.
#[tauri::command]
pub async fn fetch_remote(app: AppHandle, id: String) -> Result<SyncState> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let file = state.tracked(&id)?;
        let Some(descriptor) = file.remote.as_ref() else {
            return Ok(SyncState::Unconfigured);
        };

        let token = secrets::for_remote(&id, descriptor)?;
        let repo = state.open_repo(&file.id)?;
        remote::fetch(&repo, descriptor, token.as_deref())?;
        remote::compare(&repo, &file.branch, Some(descriptor))
    })
    .await
    .map_err(|err| Error::BackgroundTask(err.to_string()))?
}

/// Fetches, and takes the result into the score if it builds on what we have.
///
/// The one command that rewrites the user's `.gp` from something a remote
/// said, so it snapshots what was there first and refuses outright when both
/// sides have moved.
#[tauri::command]
pub async fn pull_remote(app: AppHandle, id: String) -> Result<Pulled> {
    tauri::async_runtime::spawn_blocking(move || pull::pull(&app.state::<AppState>(), &id))
        .await
        .map_err(|err| Error::BackgroundTask(err.to_string()))?
}

/// Writes a score this machine has never seen to `path` and tracks it.
///
/// The inverse of [`track_file`]: the file does not exist yet, so `path` is
/// where the remote's newest named version will land. Same triple as
/// [`set_remote`], because it is the same paste.
#[tauri::command]
pub async fn adopt_remote(
    app: AppHandle,
    path: PathBuf,
    url: String,
    auth: Option<RemoteAuth>,
    token: Option<String>,
) -> Result<TrackedFile> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let descriptor = Remote {
            url,
            auth: auth.unwrap_or_default(),
        };

        let file = adopt::adopt(&state, &path, descriptor, token.as_deref())?;
        events::tracked_files_changed(&app, state.config().tracked_files.clone());
        Ok(file)
    })
    .await
    .map_err(|err| Error::BackgroundTask(err.to_string()))?
}

/// Where a score about to be created should land. A *save* dialog, not an
/// open one: the file is what the caller is about to create. `None` is a
/// cancel.
async fn pick_save_path(app: &AppHandle, file_name: String) -> Result<Option<PathBuf>> {
    let picked = {
        // As in `pick_and_track_file`: a native dialog takes focus and the
        // panel dismisses itself when it loses it. Focus is not handed back
        // afterwards, because this dialog belongs to the extended window.
        let _hold = crate::panel::hold();
        let (sender, mut receiver) = tauri::async_runtime::channel(1);
        app.dialog()
            .file()
            .add_filter("Guitar Pro", &GP_EXTENSIONS)
            .set_file_name(file_name)
            .save_file(move |picked| {
                // Capacity 1 and a single send: this can never be full.
                let _ = sender.try_send(picked);
            });
        receiver.recv().await.flatten()
    };

    picked
        .map(|picked| {
            picked
                .into_path()
                .map_err(|err| Error::NotAFile(err.to_string()))
        })
        .transpose()
}

/// Asks where the score should land, then adopts into it.
#[tauri::command]
pub async fn pick_and_adopt_remote(
    app: AppHandle,
    url: String,
    auth: Option<RemoteAuth>,
    token: Option<String>,
) -> Result<Option<TrackedFile>> {
    let Some(path) = pick_save_path(&app, adopt::suggested_file_name(&url)).await? else {
        return Ok(None);
    };

    adopt_remote(app, path, url, auth, token).await.map(Some)
}

/// What a `gitarpro://` link is about, before anything is spent.
///
/// The name comes back from the hub rather than out of the link, so a crafted
/// link cannot say *Blackbird* and deliver something else — which is the
/// whole reason peek and redeem are separate calls.
#[tauri::command]
pub async fn peek_claim(hub: String, claim: String) -> Result<hub::ClaimPeek> {
    hub::Hub::new(&hub)?.peek(&claim).await
}

/// Redeems a claim and writes the score it buys.
///
/// The order matters and is not the obvious one: the save dialog comes
/// *before* the redemption. A claim works once, so redeeming first would mean
/// that cancelling the save dialog — an ordinary thing to do — spends it, and
/// the only retry is a new Clone on the website. Asking where the file goes
/// first costs a peek and makes cancelling free.
///
/// It cannot be made free altogether: `adopt` can still fail after the token
/// exists, and then the hub holds a credential this machine never got. That
/// is a stale row in the score's device list rather than a lost score, and
/// the error says to press Clone again.
#[tauri::command]
pub async fn adopt_claim(
    app: AppHandle,
    hub: String,
    claim: String,
) -> Result<Option<TrackedFile>> {
    let client = hub::Hub::new(&hub)?;

    // Peeked again rather than passed down from the dialog: the filename this
    // offers should come from the hub, and a value that made the round trip
    // through the webview is a value the webview could have changed.
    let peek = client.peek(&claim).await?;

    // Nothing has been spent, so this is a cancel and not a failure — the
    // same link still works.
    let Some(path) = pick_save_path(&app, adopt::file_name_for(&peek.score_name)).await? else {
        return Ok(None);
    };

    let redeemed = client.redeem(&claim, &hub::device_name()).await?;
    let auth = RemoteAuth::Token {
        username: redeemed.username,
    };

    adopt_remote(app, path, redeemed.url, Some(auth), Some(redeemed.token))
        .await
        .map(Some)
}

/// The hub a file's remote lives on, the score it is there, and the
/// credential its git remote already uses — landing is that score's own
/// business, so it needs no other.
fn on_hub(state: &AppState, id: &str) -> Result<(TrackedFile, hub::Hub, String, hub::ScoreAuth)> {
    let file = state.tracked(id)?;
    let not_on_hub = || Error::NotOnHub(file.name.clone());
    let remote = file.remote.as_ref().ok_or_else(not_on_hub)?;
    let RemoteAuth::Token { username } = &remote.auth else {
        return Err(not_on_hub());
    };
    let found = hub::hub_score(&remote.url).ok_or_else(not_on_hub)?;
    let auth = hub::ScoreAuth {
        username: username.clone(),
        token: secrets::read(&file.id)?.ok_or_else(not_on_hub)?,
    };

    let client = hub::Hub::new(found.origin.as_str())?;
    Ok((file, client, found.score, auth))
}

/// From the panel to the extended window, with main as the hub has it now: the
/// landing that found the conflicts was judged against a main this machine may
/// not have fetched. Arrives the way a `gitarpro://open` link does.
#[tauri::command]
pub async fn show_conflicts(app: AppHandle, id: String) -> Result<()> {
    fetch_remote(app.clone(), id.clone()).await?;

    let state = app.state::<AppState>();
    let file = state.tracked(&id)?;
    state.set_active(&id);
    let opener = app.clone();
    app.run_on_main_thread(move || {
        if let Err(err) = crate::window::open_extended(&opener) {
            eprintln!("[gitarpro] could not open the window for a conflict: {err}");
        }
    })?;
    events::branch_opened(&app, id, file.branch);
    Ok(())
}

/// What the window has to merge before this branch can land, as of the last
/// fetch. `None` when there is nothing to combine.
#[tauri::command]
pub fn conflict_sides(state: State<'_, AppState>, id: String) -> Result<Option<Sides>> {
    resolve::sides(&state, &id)
}

#[tauri::command]
pub fn save_choices(
    state: State<'_, AppState>,
    id: String,
    song: String,
    branch: String,
    choices: Choices,
) -> Result<()> {
    resolve::save_choices(&state, &id, song, branch, choices)
}

/// The merged score arrives as the raw request body — a score as a JSON array
/// of numbers is several times its size — so the rest travels in headers,
/// percent-encoded because a header holds ASCII only.
#[tauri::command]
pub fn commit_resolution(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<Version>> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(Error::UnreadableMerge);
    };
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| {
                url::form_urlencoded::parse(format!("v={value}").as_bytes())
                    .next()
                    .map(|(_, decoded)| decoded.into_owned())
            })
            .unwrap_or_default()
    };
    resolve::commit(
        &state,
        &header("x-score"),
        &header("x-song"),
        &header("x-branch"),
        bytes,
        &header("x-message"),
    )
}

/// The deliberate act: lands the file's current branch on main.
///
/// Pushes first, because the hub can only land the tip it has seen — pressing
/// land straight after naming a version would otherwise land the one before.
#[tauri::command]
pub async fn land_branch(app: AppHandle, id: String) -> Result<hub::LandOutcome> {
    let (file, client, score, auth) = on_hub(&app.state::<AppState>(), &id)?;

    let pusher = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        crate::push::deliver(&pusher.state::<AppState>(), &id)
    })
    .await
    .map_err(|err| Error::BackgroundTask(err.to_string()))??;

    client.land(&score, &file.branch, &auth).await
}

#[tauri::command]
pub async fn ask_first(app: AppHandle, id: String) -> Result<bool> {
    let (file, client, score, auth) = on_hub(&app.state::<AppState>(), &id)?;
    client.ask_first(&score, &file.branch, &auth).await
}

/// Ask the band first: a clean landing waits for someone on the web.
#[tauri::command]
pub async fn set_ask_first(app: AppHandle, id: String, ask_first: bool) -> Result<bool> {
    let (file, client, score, auth) = on_hub(&app.state::<AppState>(), &id)?;
    client
        .set_ask_first(&score, &file.branch, ask_first, &auth)
        .await
}

/// The scores the signed-in account is a member of.
#[tauri::command]
pub async fn scores(app: AppHandle) -> Result<Vec<hub::Score>> {
    let answer = auth::scores(&app.state::<AppState>()).await;
    auth::told(&app, answer)
}

/// Adopts one of them. The token is minted after the save dialog, as a claim
/// is redeemed after it, so cancelling leaves nothing on the hub.
#[tauri::command]
pub async fn adopt_score(app: AppHandle, id: String, name: String) -> Result<Option<TrackedFile>> {
    let Some(path) = pick_save_path(&app, adopt::file_name_for(&name)).await? else {
        return Ok(None);
    };

    let answer = auth::score_token(&app.state::<AppState>(), &id).await;
    let minted = auth::told(&app, answer)?;
    let auth = RemoteAuth::Token {
        username: minted.username,
    };

    adopt_remote(app, path, minted.url, Some(auth), Some(minted.token))
        .await
        .map(Some)
}

#[tauri::command]
pub fn auth_state(state: State<'_, AppState>) -> AuthState {
    auth::auth_state(&state)
}

/// Opens `hub`'s connect page in the browser. Calling it again starts over:
/// the link the earlier page would hand back stops working.
#[tauri::command]
pub async fn sign_in(app: AppHandle, hub: String) -> Result<AuthState> {
    auth::sign_in(&app, &hub)?;
    Ok(auth::auth_state(&app.state::<AppState>()))
}

#[tauri::command]
pub fn sign_out(app: AppHandle, state: State<'_, AppState>) -> Result<AuthState> {
    auth::sign_out(&state)?;
    auth::changed(&app);
    Ok(auth::auth_state(&state))
}

/// What the active file is anchored to. Read from the host's cache — the
/// accessibility lookup itself runs on the way to showing the panel, so this
/// stays a plain memory read.
#[tauri::command]
pub fn guitar_pro_binding(state: State<'_, AppState>) -> Binding {
    state.binding()
}

#[tauri::command]
pub fn request_accessibility() {
    crate::guitar_pro::request_access();
}

#[tauri::command]
pub fn toggle_panel(app: AppHandle) {
    crate::panel::toggle(&app);
}

#[tauri::command]
pub fn hide_panel(app: AppHandle) {
    crate::panel::hide(&app);
}

#[tauri::command]
pub fn open_extended_window(app: AppHandle) -> Result<()> {
    crate::window::open_extended(&app).map_err(Error::from)
}

/// The version downloaded and waiting for a restart, if any.
#[tauri::command]
pub fn update_ready(app: AppHandle) -> Option<String> {
    crate::update::version(&app)
}

#[tauri::command]
pub fn restart_to_update(app: AppHandle) -> Result<bool> {
    crate::update::install_and_restart(&app)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::SnapshotPolicy;
    use std::path::Path;

    /// Exercises the pipeline without a Tauri app: same calls the commands
    /// make, minus the state/event plumbing.
    fn track_and_snapshot(data_dir: &Path, file: &Path) -> (String, git::Version) {
        let id = crate::config::file_id(file);
        let repo = git::open_or_init(&data_dir.join("repos").join(&id)).unwrap();
        let bytes = std::fs::read(file).unwrap();
        let version =
            git::commit_snapshot(&repo, git::MAIN_BRANCH, &normalize_gp(&bytes), &git::me())
                .unwrap()
                .unwrap();
        (id, version)
    }

    #[test]
    fn a_resave_with_no_musical_change_adds_no_version() {
        let dir = tempfile::tempdir().unwrap();
        let score = dir.path().join("riff.gp");
        let fixture = std::fs::read(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../../packages/gpt-core/src/__fixtures__/sample.gp"
        ))
        .unwrap();
        std::fs::write(&score, &fixture).unwrap();

        let (id, _) = track_and_snapshot(dir.path(), &score);
        let repo = git::open_or_init(&dir.path().join("repos").join(&id)).unwrap();

        // Same score, saved again: only the zip timestamps differ.
        let resaved = resave(&fixture);
        assert_ne!(resaved, fixture);
        std::fs::write(&score, &resaved).unwrap();

        assert!(
            git::commit_snapshot(&repo, git::MAIN_BRANCH, &normalize_gp(&resaved), &git::me())
                .unwrap()
                .is_none()
        );
        assert_eq!(git::list(&repo, git::SNAPSHOT_REF, None).unwrap().len(), 1);
    }

    #[test]
    fn a_named_version_restores_the_exact_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let repo = git::open_or_init(&dir.path().join("repo")).unwrap();

        let first =
            git::commit_named(&repo, git::MAIN_BRANCH, b"intro v1", "Intro", &git::me()).unwrap();
        git::commit_named(
            &repo,
            git::MAIN_BRANCH,
            b"intro v2",
            "Intro reworked",
            &git::me(),
        )
        .unwrap();

        assert_eq!(git::read_score(&repo, &first.id).unwrap(), b"intro v1");
    }

    #[test]
    fn snapshots_stay_within_policy_as_saves_pile_up() {
        let dir = tempfile::tempdir().unwrap();
        let repo = git::open_or_init(&dir.path().join("repo")).unwrap();
        let policy = SnapshotPolicy {
            keep_days: 3650,
            keep_count: 5,
        };

        for take in 0..20 {
            git::commit_snapshot(
                &repo,
                git::MAIN_BRANCH,
                format!("take {take}").as_bytes(),
                &git::me(),
            )
            .unwrap();
            git::prune_snapshots(&repo, policy).unwrap();
        }

        let kept = git::list(&repo, git::SNAPSHOT_REF, None).unwrap();
        assert_eq!(kept.len(), 5);
        assert_eq!(git::read_score(&repo, &kept[0].id).unwrap(), b"take 19");
    }

    /// Rewrites the zip headers the way a second Guitar Pro save would.
    fn resave(bytes: &[u8]) -> Vec<u8> {
        use std::io::{Cursor, Read, Write};

        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let options = zip::write::SimpleFileOptions::default()
            .compression_method(zip::CompressionMethod::Deflated)
            .last_modified_time(zip::DateTime::from_date_and_time(2026, 7, 26, 11, 5, 30).unwrap());

        let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for index in (0..archive.len()).rev() {
            let mut entry = archive.by_index(index).unwrap();
            let name = entry.name().to_owned();
            if entry.is_dir() {
                writer.add_directory(name, options).unwrap();
                continue;
            }
            let mut data = Vec::new();
            entry.read_to_end(&mut data).unwrap();
            writer.start_file(name, options).unwrap();
            writer.write_all(&data).unwrap();
        }
        writer.finish().unwrap().into_inner()
    }
}
