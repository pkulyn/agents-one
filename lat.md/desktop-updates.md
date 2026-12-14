# Desktop Updates

Automatic desktop updates are a build-time capability. Unsigned and portable builds can check public GitHub releases and direct users to download and install a new version manually.

[[src/main/app/updater.ts#resolveDesktopUpdatePolicy]] permits `electron-updater` only for a packaged, non-portable build compiled with `AGENTS_ONE_SIGNED_AUTO_UPDATE_BUILD=1`. The main bundle receives that value through [[electron.vite.config.ts]]; changing a runtime environment variable cannot enable an unsigned binary. Missing or corrupt update preferences also default to disabled.

[[src/main/app/updater.ts#setupUpdater]] always registers the version and policy IPC surfaces. When policy denies automatic updates, download/install handlers remain inert and the updater module is never loaded. [[src/renderer/src/components/settings/AboutPane.tsx#AboutPane]] keeps version checks available and shows a fixed GitHub download link only when a newer release is found. It omits the unsigned-build warning and automatic-update toggle.

The release source metadata in `electron-builder.yml` points to `pkulyn/agents-one`, but the Alpha workflow always packages with `--publish never`. Enabling in-app updates later requires a signed release pipeline, verified update metadata/source, an installation-and-upgrade dry run, and a tested rollback path before setting the build-time flag.

## Manual GitHub release checks

[[src/main/app/release-check.ts#checkLatestDesktopRelease]] queries the fixed public latest-release endpoint with a 15-second deadline and compares stable versions without downloading executables.

Network, HTTP and malformed-metadata failures remain errors rather than claiming the installed version is current.

## Manual update IPC acceptance

Unsigned packaged-app IPC checks return a newer release while download, install and automatic preference changes remain inert.

Renderer tests cover the actionable check button, manual GitHub link, removed warning/toggle, error/retry state and navigation below Logs and Diagnostics.

## Independent Windows candidate acceptance

Release acceptance binds packaged UI evidence to an immutable source SHA and artifact hashes. Historical passes and successful CI do not replace the candidate's clean-machine installation, Runtime recovery, and data checks.

Candidate acceptance covers installer and portable verification, real Runtime conversations, Gateway reconnection and restart reconciliation, [[backup-recovery#Rollback-safe restore]], schedules, desktop crash recovery, upgrade, uninstall, and rollback. Electron userData isolation does not imply core Hermes data isolation; both paths must be verified before fault tests.

Every required scenario records Pass, Fail, Blocked, N/A, or an explicitly approved waiver with evidence. Missing credentials, UI control, old packages, or test Host permissions remain visible blockers. Repository protection, licensing, release approval, and signed-update policy require maintainer sign-off before the overall release can be Go.

## Cumulative desktop feature acceptance

A replacement desktop must retain accepted mobile access and agent onboarding behavior. A clean branch and passing tests are insufficient when that branch omits cumulative features.

The Windows after-pack hook invokes `scripts/verify-desktop-resource.mjs` against the actual ASAR. It checks the Main chunk imported by the bootstrap, independent Owner workers, projectless permission policies, and the Renderer chunks reachable from HTML. Mobile settings navigation and attachment cards must all be present; unused leftover chunks cannot satisfy the gate. Settings navigation and onboarding component tests bind the feature markers to working controls. This static gate supplements isolated packaged UI checks and real-device acceptance; it does not certify cloud connectivity.

Before promoting any candidate to current, run this verifier from the cumulative workspace, including when the candidate was built in another worktree. Record fresh artifact hashes and source provenance for that candidate. Historical results must not be inherited as current evidence.

## Committed source and independent promotion

Local desktop delivery uses one cumulative source baseline and an independent publisher outside candidate worktrees. A clean but incomplete historical branch cannot replace the accepted application.

Release builds set `AGENTS_ONE_RELEASE_BUILD=1`. `scripts/desktop-source-receipt.mjs` rejects dirty, untracked or ignored build inputs and derives an embedded receipt from Git objects. The independent publisher requires the candidate commit to descend from the accepted baseline, matches the embedded receipt to that clean source and invokes its own retained package verifier. Candidate-side scripts cannot reduce the gate. Ordinary development builds remain usable for development and are not promotion candidates.

The publisher serializes resource-only promotion, refuses running applications and incompatible native sidecars, backs up current data and resources, and records a recoverable transaction. Actual loading and phone acceptance are separate evidence. Successful promotion advances the required baseline; recovery restores only resources and never overwrites newer user data.

## Settings navigation acceptance

Mobile access acceptance verifies a reachable navigation entry and the selected profile pane, independently of the presentation order of general settings.

The navigation component test clicks the mobile entry, checks its active state and verifies the requested profile. Changing the order of appearance, language, voice and data settings must not hide that entry or replace it with an inert feature marker.

## Immutable candidate dependency gate

Every rebuilt Windows candidate uses a fixed commit and its lockfile, and must pass the current dependency audit before packaging or artifact upload.

A previously passing candidate can fail a later rebuild when new advisories affect its locked dependencies. Compatible dependency fixes create a new candidate SHA; they do not change the original candidate or waive the release gate. The Windows clean runner repeats all three gate rounds and packaged-app smoke checks before uploading that candidate. Artifact upload alone does not approve RC1 or publish a Release.

## Dependency audit enforcement

Both production-only and full dependency audits reject every high or critical finding. Fixed builder dependencies do not retain a historical advisory waiver.

Policy tests remove inherited case variants of npm_execpath before installing a controlled audit fixture, including when launched through npm test on Windows. Main-process tests canonicalize their existing TEMP/TMP directories before creating fixtures; deliberate alias and junction cases remain explicit.

Unavailable, malformed or inconsistent npm audit results fail the gate. A lockfile repair still requires installation, Runtime dependency probes and candidate regression before packaging.

## Generated contract formatting

The mobile contract generator formats its JSON outputs with the repository Prettier configuration, so regeneration and the formatting gate agree without changing schema or fixture values.

Its check mode compares all six generated outputs byte for byte. Android Room schema exports remain checked as JSON; formatting preserves their parsed contents and identity hash.

## Dependency notice completion

The distributed third-party notice includes the full MIT terms alongside preserved npm author declarations when a shipped archive omits a standalone file. It also retains the Standard Webhooks library license from its exact published gitHead.

This supplements the generated originals without assigning project MIT terms to proprietary components or inferring missing copyright years.

## Stable version promotion

Version 0.1.2 promotes the cumulative collaboration, attachment and native-input improvements into a new immutable Windows release, with matching root package and lockfile metadata.

A stable version number does not enable unsigned automatic updates. The release build still requires the signed-update build flag before updater code is loaded, and new installer hashes and source receipts identify the promoted package separately from its accepted candidate.

## First major desktop release

Version 1.0.0 promotes the verified One agent and shared workspace into the first major Windows release, with synchronized root package/lockfile metadata and a bilingual product README.

The immutable Windows workflow remains responsible for checks, installer/portable packaging, smoke testing, checksums and source identity. Android versioning is independent; unsigned desktop packages continue to use manual updates.

## Windows 1.3.0 release scope

The 1.3.0 desktop combines task-scoped remote project work, verified file delivery and QR-based browser access. Host, Connector and Connect remain separately deployed; the Android preview has an independent version.
