export default {
  taskMode: {
    label: "Task type",
    single: "Task type: Single agent",
    collaboration: "Task type: Multi-agent collaboration",
    participants: "{{count}} agents",
    editTeam: "Edit team",
    busy: "A task is running. Switch modes after it ends.",
    switchSingle: "Switch to a single agent",
    preserveHistory:
      "Only future execution changes. Existing messages and collaboration history are retained.",
    replyAgent: "Agent for future replies",
    saveFailed: "Could not switch modes. Please retry.",
    unavailable: "The agent or collaboration settings are unavailable.",
    incomplete:
      "The team is incomplete or an agent is unavailable. Edit the team before dispatching.",
  },
  collaborationProgress: {
    empty: "No delivery or intervention records yet.",
    context: "Current context",
    title: "Collaboration progress",
    completed: "{{done}}/{{total}} completed",
    view: "View and discuss",
    details: "Delivery and intervention history",
    status: {
      pending: "Waiting",
      running: "Running",
      retrying: "Retrying",
      succeeded: "Completed",
      failed: "Failed",
      blocked: "Blocked",
      waiting_for_user: "Waiting for input",
      paused: "Paused",
      needs_review: "Needs review",
      cancelled: "Cancelled",
    },
  },
  retiredWebRuntime:
    "Web agents have been retired. You can still read this conversation.",
  scrollToLatest: "Jump to latest message",
  skills: {
    title: "Discovered Skills",
    note: "Metadata only. Agents One does not load or execute these Skills in the main process.",
    empty: "No displayable Skills were found.",
  },
  proposal: {
    aria: "Agent collaboration suggestion",
    title: "Multi-agent collaboration suggested",
    adjust: "Adjust collaboration plan",
  },
  commands: {
    new: "Start a new Runtime conversation",
    clear: "Clear and start a new Runtime conversation",
    branch: "Create a read-only analysis branch from this conversation",
    branchHint: "Optional branch name",
    skills: "Choose a skill for your next task",
    help: "Browse commands available for this agent",
  },
  progress: {
    accepted: "Task accepted. Waiting for the agent…",
    process: "Pi started. Loading session…",
    prompt: "Pi is processing the request. Waiting for the model…",
    generating: "The model is generating content…",
    rpcReady: "Pi connected. Waiting for native prompt preparation…",
    dispatching: "Submitting task…",
    preparing: "Thinking and preparing to execute…",
    agentPreparing: "{{agent}} is thinking and preparing to execute…",
  },
  pendingInput: {
    confirm: "Confirm send ↑",
    confirmed: "Confirmed",
    waiting: "Queued follow-up",
    stopped:
      "Task stopped. Pending messages are kept for editing, deletion or retry.",
    queue: "Pending supplementary messages",
    pending: "Pending",
    sending: "Awaiting receipt",
    failed: "Not delivered",
    edit: "Edit pending message",
    delete: "Delete pending message",
    retry: "Retry delivery",
    editText: "Edit supplementary message",
    paused: "Delivery paused while editing",
    save: "Save changes",
  },
  feedback: {
    useToolbar:
      "This command was removed. Use the conversation or model controls.",
    newConversation: "New conversation",
    branchRequiresMessage:
      "Send and save at least one conversation message before creating a branch.",
    branchFromReply:
      "Continue from the selected reply; retain only user-visible messages and execution summaries.",
    branchFromConversation:
      "Continue from this conversation; retain only user-visible messages and execution summaries.",
    branchFailed: "Could not create the conversation branch.",
    commandBusy:
      "The previous Runtime command is still running. Do not submit it again.",
    commandRequired: "Enter a complete slash command.",
    skillsLoadFailed:
      "Could not read local Skill metadata. No Skill was executed.",
    compactPending:
      "A context compaction request is already awaiting confirmation.",
    attachmentsRejected:
      "/{{command}} does not accept attachments. Your input was preserved.",
    commandApiUnavailable:
      "This app version does not provide the Runtime command control interface.",
    commandFailed: "The Runtime command failed.",
    emptyPrompt: "The Runtime command returned an empty prompt template.",
    commandNeedsInput: "This Runtime command needs further confirmation.",
    commandComplete: "Runtime command completed.",
    adjustNow: "Adjust now",
    inputMode: "Running input mode",
    inputModeHint:
      "Adjust now sends native input without stopping the task. If unavailable, your input is preserved with an explanation. You can also queue a follow-up.",
    supplementResuming:
      "The current step stopped. Continuing the same conversation with your update.",
    sendSupplement: "Send update",
    nativeInputUnavailable:
      "This run cannot accept this native update. Your input was preserved and the task was not interrupted. You can queue a follow-up instead.",
    supplementSending:
      "Submitting your update; waiting for the agent to acknowledge it.",
    supplementDelivered:
      "Update delivered to the active agent. It will adjust when it can process input.",
    sharedSupplement:
      "Update shared with subsequent roles. Some active transports need stop-and-resume to apply it now.",
    supplementFailed:
      "Delivery could not be confirmed. Your input was preserved.",
    queuedFollowUp:
      "Update queued. Follow-ups will be sent in order after the current run finishes.",
    steeringUnavailable:
      "This Runtime did not declare mid-run steering support. The message was preserved without being sent or interrupting the task.",
    readOnlyBranch:
      "This is a read-only analysis branch. Writing requires a separate implementation branch with its own worktree. The message was not sent.",
    collaborationSaveFailed:
      "Could not save the collaboration plan. Try again later.",
    currentUserRequest: "Current user request:\n{{prompt}}",
    taskFailed: "Task request failed.",
    noFinalAfterEvents:
      "The agent ended this turn during tool use or reasoning without submitting a final response. The task is not considered complete; use Continue to request a final response, or submit it again.",
    noFinal:
      "The agent did not return a displayable final response for this turn.",
    failureWithoutDetail:
      "The task failed, but the agent did not return a detailed error.",
  },
  transcript: {
    user: "User",
    agent: "Agent",
    intro:
      "Here is the recent context from this conversation. Continue your response using it.",
    current: "Current user message: {{prompt}}",
    entry: "{{role}}: {{content}}",
  },
  question: {
    useBestJudgment: "Use your best judgment and continue.",
  },
  events: {
    wordInputError:
      "Unable to read the Word document. Check that it is valid, unencrypted, and in .docx format.",
    modelErrors: {
      quota:
        "The model's quota or usage limit has been reached. Choose an available model or check your quota, then retry.",
      auth: "Model authentication failed. Check your API key or login, then retry.",
      model:
        "The model is unavailable or does not support these attachments. Choose a model that supports this input.",
      network:
        "Unable to connect to the model service. Check the network or service status, then retry.",
    },
    modelsUnavailable:
      "No OpenCode model is available. Check model access or quota, then retry.",
    noDetail: "The Runtime did not provide details.",
    cancelled: "Task cancelled",
    timedOut: "Task timed out. Please try again.",
    inactive:
      "No response for 10 minutes. You can keep waiting or stop and retry.",
    traceUnavailable: "Reasoning trace unavailable",
    executionTraceUnavailable:
      "Execution details · no reasoning or tool events reported",
    toolsWithoutReasoning:
      "The agent Runtime reported tool calls for this turn but did not provide a displayable reasoning summary.",
    lifecycleOnly:
      "The agent Runtime returned only lifecycle events and a final response, without a displayable reasoning summary or tool-call events.",
  },
  close: "Close",
  cancel: "Cancel",
  model: {
    picker: "Choose a model for this conversation",
    title: "Model",
    scope: "Applies only to this conversation and does not change defaults",
    list: "Model list",
    search: "Search models",
    manage: "Manage models",
    providers: "Providers",
    vision: "Vision",
    current: "{{model}} (current conversation)",
    empty: "This Runtime did not return any switchable models.",
    confirm: "Switch model",
    unavailable: "Selected by the runtime",
    loading: "Loading available models",
    switching: "Switching model: {{model}}",
    label: "Model: {{model}}",
    loadingTitle: "Loading this Runtime's model list…",
    switchingTitle: "Switching to model: {{model}}…",
    switchTitle: "Model: {{model}}; click to switch the conversation model",
    choose: "Choose a model for this conversation",
    noMetadata: "The remote agent did not provide model metadata",
  },
  thinking: {
    currentRun: "Reported this run: {{level}}",
    nextRun: "Next-run setting: {{level}}",
    unreportedTitle: "The runtime did not report an effective thinking level.",
    lastRun: "Last run: {{level}}",
    nativeDefault: "Managed by this Runtime or model",
    picker: "Choose a reasoning level for this conversation",
    title: "Reasoning",
    scope: "Only levels supported by the current model are shown",
    list: "Reasoning level list",
    option: "{{label}} ({{level}})",
    empty: "The current Pi model did not declare switchable reasoning levels.",
    confirm: "Switch reasoning level",
    auto: "Auto",
    level: "Reasoning level: {{level}}",
    busyLabel:
      "Reasoning level: {{level}}; switch after the current task finishes",
    loading: "Loading reasoning levels",
    switching: "Switching reasoning level: {{level}}",
    busyTitle:
      "The current task is running. You can switch reasoning levels after it finishes.",
    loadingTitle: "Loading reasoning levels supported by the current Pi model…",
    switchingTitle: "Switching the conversation reasoning level…",
    switchTitle:
      "Reasoning is determined by the current {{runtime}} model; click to view or switch",
    openCodeLabel:
      "Reasoning level: Auto; OpenCode ACP did not provide switchable options",
    openCodeTitle:
      "OpenCode ACP did not declare switchable reasoning levels. The current model controls reasoning automatically.",
    automaticLabel:
      "Reasoning level: Auto; this Runtime did not provide switchable options",
    automaticTitle:
      "This Runtime did not declare switchable reasoning levels. The model or Runtime controls reasoning automatically.",
    levels: {
      off: "Off",
      minimal: "Minimal",
      low: "Low",
      medium: "Medium",
      high: "High",
      xhigh: "Extra high",
      max: "Maximum",
    },
  },
  compact: {
    dialog: "Confirm conversation context compaction",
    title: "Compact this conversation's context?",
    description:
      "This calls the Runtime's native compaction feature and replaces conversation history with a summary.",
    focus: "Keep focus on: {{instructions}}",
    confirm: "Compact context",
  },
  cancelResume: {
    queue: "Follow up after this round",
    dialog: "Confirm stop and resume with a new message",
    title: "Stop the current run and resume with a new message?",
    description:
      "This Runtime does not support native mid-run steering. It will be cancelled only after confirmation, then the same conversation will continue with the new message.",
    confirm: "Stop and continue",
  },
  webAction: {
    required: "{{provider}} needs you to complete an action",
    open: "Open {{provider}} window",
    continue: "I've finished; continue",
  },
  executionTarget: {
    label: "Execution path",
    manage: "View execution locations",
    menuTitle: "Execution locations for this task",
    agent: "Agent",
    executionDevice: "Agent runs on",
    localExecution: "This computer",
    builtinExecution: "Agents One built-in runtime",
    remoteRuntimeHost: "Remote Runtime device",
    managedConnect: "Agents One Connect remote device",
    selfHostedGateway: "Self-hosted Gateway remote device",
    workspaceDevice: "Project workspace",
    localWorkspace: "This computer · {{workspace}}",
    localWorkspaceGrant:
      "Shared with the remote agent through a Workspace Grant",
    noWorkspace: "No project selected",
    workspaceUnavailable:
      "This Runtime did not declare workspace access capability",
    health: "Connection status",
    healthHealthy: "Available",
    healthDegraded: "Limited",
    healthUnreachable: "Unreachable",
    healthUnsupported: "Unsupported",
    healthUnknown: "Not checked yet",
    nativeAuth: "Provider sign-in",
    nativeAuthAuthenticated: "Signed in",
    nativeAuthUnauthenticated: "Not signed in",
    nativeAuthUnknown: "Not reported",
    connectToken: "Connect credential",
    connectTokenConfigured: "Configured",
    connectTokenMissing: "Missing",
    connectTokenNeedsReauth: "Needs re-authorization",
    usage: "Usage limits",
    usageResets: "Resets {{time}}",
    usageUnavailable: "The provider has not reported quota windows",
    fileHistoryOpen: "Office file history",
    fileHistoryTitle: "Office file history",
    fileHistoryHint:
      "Pre-change copies captured on this computer before a remote agent wrote or deleted a project file.",
    fileHistoryClose: "Close file history",
    fileHistoryLoading: "Loading file history...",
    fileHistoryEmpty: "No Office file changes have been captured yet.",
    fileHistoryDeleted: "deleted",
    fileHistoryRestore: "Restore",
    fileHistoryRestoring: "Restoring...",
    fileHistoryRestored: "Restored {{path}}.",
    fileHistoryConfirm:
      "Restore {{path}}? The current file is snapshotted first so this can be undone.",
    fileHistoryOperation: {
      write: "modified",
      delete: "deleted",
      rollback: "restored",
    },
  },
  permissions: {
    saveFailed:
      "Could not change the execution policy. Check the current policy and try again.",
    manage: "Manage permissions for this task",
    auto: "Autonomous",
    readOnly: "Read-only",
    fullAccess: "Full access",
    autoHint:
      "Read, query, search the web, create and edit; document deletion requires confirmation",
    readOnlyHint:
      "Read files, query and search the web; cannot create, edit, move or delete files",
    unavailable: "This Runtime did not declare usable write permissions",
    remoteFullHint:
      "Read, create and edit on the remote host; deletion needs no further confirmation",
    remoteNativeFullHint: "Full access runs on the remote device.",
    hostReadOnlyHint:
      "This remote Host only declares read-only access. Update the Host or enable writes before using Auto or Full access.",
    hostFullUnavailable:
      "This remote Host did not declare full-access capability",
    hostFullNeedsProject:
      "This remote Host only supports full access with a linked project. Select a project or update the Host.",
    officeProcessHint:
      "Files, terminal, Git, tests and builds run on the Office computer; commands may access its network and local credentials",
    officeGrantScope:
      "This run grants {{device}} read/write and command execution on {{workspace}}; it is revoked when the conversation ends.",
    officeGrantDevice: "the remote execution device",
    officeGrantWorkspace: "the current project",
    fullHint:
      "Read, search the web, create and edit; commands and deletions need no further confirmation",
  },
  isolation: {
    worktree: "Worktree branch",
    container: "Container",
    remote: "Remote execution",
    host: "Local execution",
    boundary: "Execution boundary: {{level}}",
  },
  webPreview: {
    show: "Show web preview",
    hide: "Hide web preview",
  },
  collaboration: {
    saveHint:
      "Saving keeps instructions for later. Send to this agent starts execution immediately.",
    savedInstruction: "Saved instruction",
    executionSettings: "Permissions and reassignment",
    dashboard: "Collaboration dashboard",
    dashboardAria: "Agent collaboration dashboard",
    showDashboard: "Show collaboration dashboard",
    hideDashboard: "Hide collaboration dashboard",
    implementationGuidance:
      "Re-implement based on the acceptance result and publish a complete deliverable with its path, SHA-256, source machine, and change summary.",
    intervention: "Role intervention",
    interveneRole: "Intervene: {{role}}",
    closeIntervention: "Close role intervention",
    currentStatus: "Current status: {{status}}",
    status: {
      running: "Running",
      paused: "Paused",
      waiting: "Waiting for input",
      handedOff: "Handed off",
      pending: "Pending",
    },
    you: "You · {{visibility}}",
    shared: "Shared",
    private: "This role only",
    instructionPlaceholder:
      "Describe what to correct, available materials, or handling requirements…",
    instructionLabel: "Instruction for the current role",
    rolePermission: "Role permission",
    inheritPermission: "Inherit task permission (current: {{permission}})",
    fullAccessOption:
      "Full access (read, create and edit; no further deletion confirmation)",
    privateWorkspaceHint:
      "Private exchanges and this turn’s artifact summaries are not shared automatically. Authorized members can still read files in the shared workspace.",
    shareHint:
      "Share with the collaboration so later roles can read this exchange",
    currentAgent: "Current agent",
    reassignRole: "Reassign current role",
    pauseRole: "Pause this role",
    saveInstruction: "Save instruction",
    communicating: "Communicating…",
    sendToAgent: "Send to this agent",
    blockedBy:
      "Waiting for {{role}} ({{agent}}). This message will not be sent to another agent.",
    openBlocker: "Open the blocking role",
    interventionFailed:
      "The intervention did not complete. Check the current role before retrying.",
    continueTasks: "Continue downstream tasks",
    briefRequired:
      "Send and save the initial task brief before the platform can safely resume this role.",
  },
  collaborationRun: {
    cancelFailed:
      "The agent has not confirmed cancellation. Downstream roles are paused; check this agent’s running state before retrying.",
    unrecoverable:
      "This run cannot be recovered, possibly because the desktop app restarted while it was running. Send the task again in this conversation.",
    singleAgent:
      "This turn was handled as a single-agent task; collaboration was not started.",
    persistenceFailed:
      "The response was received, but saving the local conversation record failed. The run itself completed normally.",
    defaultBrief: "Complete the task according to the collaboration plan.",
    finalReviewRole: "{{role}} · Final acceptance summary",
    finalReviewResponsibility:
      "Summarize final acceptance using only the deliverables and acceptance evidence registered by the platform; do not redo another role's work.",
    finalReviewContext: "All handoffs, deliverables, and acceptance evidence",
    missingResumeRole:
      "The collaboration role to resume no longer exists. Reconfigure the collaboration roles.",
    dependencyIncomplete:
      "A prerequisite role has not completed. This role cannot continue without its handoff.",
    agentRequired:
      "Collaboration requires at least one role with an assigned agent.",
    permissionPreflightFailed: "{{role}} failed permission preflight",
    implementationPermissionBlocked:
      "An implementation role lacks permission. Waiting for the collaboration configuration to be adjusted.",
    notStarted: "Collaboration did not start:\n{{reason}}",
    linkedProject: "Linked project",
    workspacePreflightFailed: "{{role}} failed workspace preflight",
    workspaceBlocked:
      "Workspace reachability preflight failed. Waiting for the collaboration configuration to be adjusted.",
    evidenceGenerationFailed:
      "Could not create the read-only project evidence bundle.",
    evidenceGenerated: "Read-only project evidence bundle created",
    evidenceRecipients: "{{name}}; sent only to {{roles}}",
    evidencePrepareFailed:
      "Could not prepare the read-only project evidence bundle.",
    roleEvidenceFailed: "Could not prepare the evidence bundle for {{role}}",
    evidenceBlocked:
      "Preparing the read-only project evidence bundle failed. Waiting for user input.",
    evidenceUnsafe:
      "Collaboration did not start: the read-only project evidence bundle required by remote roles could not be created safely. {{reason}}",
    workspacePassed: "Workspace reachability preflight passed",
    joinBlocked:
      "A prerequisite branch did not succeed, so the join role was not started.",
    roleNoAgent: "No usable agent is configured for {{role}}.",
    roleParallelStarted: "{{role}} started in parallel",
    pausedByUser: "The user paused this role. Waiting for input.",
    cancelled: "The collaboration task was cancelled.",
    roleIncomplete: "{{role}} did not complete.",
    roleWaitingReason:
      "{{role}} did not complete and is waiting for input: {{reason}}",
    deliveryPublished: "{{role}} published delivery evidence",
    noVerifiableDelivery:
      "{{role}} did not publish a verifiable file or code change.",
    interventionAnswered: "{{role}} answered the intervention",
    acceptancePassed: "Final acceptance passed",
    acceptanceFailed: "Final acceptance did not pass",
    handedOff: "{{role}} handed off",
    requestFailed: "Task request failed.",
    roleStartFailed:
      "{{role}} could not start and is waiting for input: {{reason}}",
    dependencyBranchBlocked:
      "{{role}} did not succeed, so dependent branches were not started.",
    noAcceptanceRole:
      "No acceptance role was assigned, so the platform did not automatically determine whether the delivery met the requirements.",
    roleNoAgentDownstream:
      "No usable agent is configured for {{role}}; downstream roles were not started.",
    roleStarted: "{{role}} started",
    cancelledBeforeCompletion:
      "The collaboration task was cancelled before the current role completed.",
    agentRoleIncomplete: "{{agent}} did not complete the {{role}} role.",
    roleFailed: "{{role}} failed and is waiting for input.",
    verificationPublished: "{{role}} published verification evidence",
    noDeliveryDownstream:
      "{{role}} did not publish a verifiable file or code change, so downstream roles will not start. Use Intervene to add delivery requirements; if needed, change this role to Full access and retry.",
    noRealDelivery:
      "{{role}} did not deliver a real artifact and is waiting for input.",
    incompleteDelivery: "{{role}} did not publish a complete deliverable",
    deliveryDetailsPending: "{{role}} deliverable details are incomplete",
    deliveryDetailsMissing:
      "Path, SHA-256, source machine, or change summary is missing. Acceptance will mark this as low-confidence evidence.",
    acceptanceRejected: "Final acceptance failed",
    acceptanceReview: "Final acceptance requires manual review",
    guidedReplyComplete:
      "{{role}} completed the directed conversation. Waiting for user confirmation before continuing.",
    autoReassigned:
      "{{role}} did not pass and was automatically reassigned to {{implementationRole}}",
    autoCorrectionLimit:
      "The automatic correction limit was reached. Waiting for user intervention.",
    roleStartWaiting: "{{role}} could not start and is waiting for input.",
    visibilityShared: " (shared with collaboration)",
    visibilityPrivate: " (this role only)",
    reassignedWaiting:
      "{{role}} was reassigned. Waiting for it to complete again before continuing.",
    reassigned: "{{role}} was reassigned",
    reassignedDetail:
      "Reassigned to {{agent}}; waiting for the user to send a new directed instruction.",
    taskTitle: "Collaboration task",
    acceptanceReassignedDetail:
      "Reassigned to {{agent}}; continuing from the acceptance stage.",
    acceptanceReassignFailed: "Could not reassign acceptance.",
    acceptanceRecordPreserved:
      "Acceptance reassignment failed; the original collaboration record was preserved: {{reason}}",
  },
  artifactRetry: {
    label: "Resync remote artifacts",
    title: "Some remote artifacts are temporarily unavailable",
    description:
      "The task has completed. You can resync these artifacts separately without rerunning it.",
    unnamed: "Unnamed artifact",
    actionLabel: "Resync artifact {{name}}",
    syncing: "Syncing…",
    retry: "Resync",
    runUnavailable:
      "The current run is unavailable, so the artifact cannot be resynced.",
    success:
      "The artifact was resynced and can be opened from the attachments on this response.",
    failed: "Could not resync the artifact. Try again later.",
  },
  linkedProject: "Linked project",
} as const;
