# Repository presentation and licensing

The repository homepage introduces Agents One through its product visuals and links to licensing details.

## Bilingual README story

The English and Chinese homepages follow the same sequence and use actual product visuals to explain Agents One.

The product story starts with the current startup scene and verified release/CI/platform/license badges, then introduces One as the built-in agent alongside existing local and compatible remote agents.

The top and footer website links in both languages target the English landing page at `https://www.agentsone.cn/en.html`. Release-preparation notices are omitted from the release-ready README.

Both homepages follow the same order: brand scene, website/download navigation, value, product film, One capabilities, shared workspace, first use, folded connection guidance, trust boundaries, contribution and license. The startup image is captured from the production component at its settled frame without brightness edits. A short GIF excerpt links directly to the maintainer-provided full MP4 using GitHub’s raw-file query, avoiding the oversized blob preview; the film is identified as a designed product presentation.

## Installation and connection guidance

Both READMEs explain verified Windows downloads, SmartScreen, local CLI prerequisites, remote Gateway/Connector/Connect deployment and independent Android Owner pairing.

The guide distinguishes released packages from main-branch improvements, links the Android debug prerelease and its checksum, and separates remote-agent pairing credentials from mobile Owner management keys. Detailed mobile provisioning remains in the already-public Connect README; private deployment configuration and acceptance evidence are not linked or published.

## MIT license and inherited notices

Original Agents One contributions use MIT while inherited code, fonts, dependencies, and historical permissions remain identifiable.

The root `LICENSE` covers licensor-owned Agents One contributions. `THIRD_PARTY_NOTICES.md` retains the inherited hermes-desktop author's MIT notice and links to the Oxanium OFL notice; dependencies and other assets keep their own licenses. README and contribution guidance state the current MIT grant without rewriting historical copies or upstream authorship.

`electron-builder.yml` copies the current MIT license, inherited MIT notice, and Oxanium font notice into packaged `resources/notices` so binary recipients can inspect the applicable terms.

## Release and source publication boundary

Publishing development source and certifying a Windows installer are separate decisions with explicit evidence and known integration limits.

Both READMEs link the public known issues. Local OpenCode deadline and cancellation checks establish the adapter's tested behavior; remote Hermes transcript continuation remains experimental until its actual Connector contract is verified. The release-ready README describes the One-capable 1.0.0 feature set and links the published Release dynamically; internal publication state remains separate until validation and upload complete. Android 0.1.13-dev-debug is distributed separately as a debuggable prerelease with its own source identity and checksum; it does not change the Windows release.

## Dependency audit gate

CI blocks high or critical advisories in both production dependencies and the full dependency graph.

The gate checks production dependencies independently, then checks the full graph. Historical dependency exceptions do not waive a new candidate audit; unavailable or malformed results also fail the gate.

Runtime HTTP dependencies stay within the MCP SDK's supported ranges. The semver patch is limited to affected 7.x consumers; 5.x and 6.x retain their own patched lines. Only tools using the named minimatch APIs opt into the new matcher. The legacy ASAR crawler and cleanup library still require the callback-style glob API, so a blanket major-version override is unsafe.

## Packaging file privacy

The packaging filter must retain application code and resources while excluding nested environment files, npm credentials, local backups and sandbox data, independent of Git ignore rules.

A regression uses the actual builder FileMatcher and the configured file patterns so dependency upgrades cannot silently change the exclusions.

## CI change routing

The required `check` job always returns. Explicit documentation-only changes run formatting and public-scope validation without application builds, runtime tests or dependency audits.

The classifier is loaded from the comparison base rather than the proposed revision. It compares immutable Git SHAs, includes deleted and renamed inputs, and falls back to full checks when unavailable. Workflows, dependencies, scripts, executable files and unknown inputs take the full path. The routing regression runs on both paths; release validation always uses the full gate.

## Public documentation boundary

Public documentation covers supported usage, integration contracts and safe contributions; internal requirements, future plans and development evidence remain private.

`docs/` uses a default-deny Git ignore policy. `.github/public-documents.json` explicitly lists permitted Markdown and documentation files; `scripts/check-public-documents.mjs` validates the tracked tree in CI. Local skills, agent settings and internal planning records are excluded. Necessary architecture and test specifications remain linked to source through lat.

## Immutable Windows release identity

Windows release validation checks one immutable SHA and emits installer, portable, checksums and source identity together. Draft publication is optional and stable or prerelease status is explicit.

Packaging embeds the committed source receipt. The identity writer rejects a different source commit or tree and requires both binaries. Validation-only runs may reuse the current package version without altering its existing tag; draft publication rejects a tag pointing elsewhere. The historical RC1 wrapper remains validation-only by default. Unsigned packages retain manual updates.

## Private specification boundary

Public source and tests are self-contained. Local execution plans, device acceptance records and private architecture specifications stay outside the repository and are not required to build or test a clean checkout.

## Generated contract checkout consistency

Generated JSON and Kotlin contract files retain LF bytes even when Git core.autocrlf is enabled. Fresh Windows checkouts must pass the same exact generation check as other hosts.

A regression exports the tracked files with real Git checkout-index and compares them to index bytes; schema or fixture changes still require regeneration.

## Portable development fixtures

Public tests use reserved example endpoints and generic project names. Screenshot tests write to the Java temporary directory; developer launch/build scripts take tool locations from explicit arguments or standard user environment settings.

The desktop launcher accepts an optional NodePath and otherwise uses PATH. Android builds accept explicit portable tool paths or JAVA_HOME, ANDROID_SDK_ROOT/ANDROID_HOME, GRADLE_USER_HOME and GRADLE_HOME; no machine-specific drive layout is required. These choices do not migrate application configuration or change packaged Runtime behavior.

## Generated Android build output

Repository lint and formatting gates exclude Gradle build and cache directories. Generated reports are not authored JavaScript or HTML and must not change source quality results after Android tests run.

The exclusion is limited to Android build/cache output; Android source, development scripts and tracked contract inputs remain subject to the existing checks.

## Public privacy gate

Public source checks reject identifying home paths, non-example email addresses, selected provider credentials, private record markers and public IP endpoints. Media and other binary files require reviewed SHA-256 entries.

CI and Windows release validation run the gate. Synthetic security fixtures use exact file/rule/line fingerprints, so changed fixtures require review. The gate does not inspect pixel content or unpack archives; screenshots, films and downloadable packages still need separate review. Keep legitimate copyright and package notices intact with exact line approvals. Legacy unused previews are excluded from the public tree; tests use synthetic account and document names.

## Outgoing commit review

The pre-push check and CI inspect newly reachable Git objects, including intermediate commits, rather than relying on the final working tree. A later revert cannot hide a sensitive commit.

`scripts/check-public-push.mjs#checkPush` reads every ref update, compares new branches to the fetched public main and inspects annotated tags. `checkRange` checks raw authors, committers, messages, document paths and changed blobs. Missing history or unsupported entries block submission. Reports identify the rule and short commit ID without printing matched data. The check complements existing history protections and is not a full historical purge.
