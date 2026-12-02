export default {
  title: "Collaboration roles",
  handingOff: "The platform is handing work off between roles",
  roleCount: "{{count}} roles",
  communicateWithRole: "Talk to {{agent}} ({{role}})",
  communicateWith: "Talk to {{agent}}",
  intervene: "Intervene",
  status: {
    pending: "Pending",
    running: "Running",
    succeeded: "Handed off",
    failed: "Failed",
    blocked: "Blocked",
    waiting_for_user: "Waiting for input",
    paused: "Paused",
    retrying: "Retrying",
    needs_review: "Needs review",
    cancelled: "Cancelled",
  },
  artifactsTitle: "Deliverables & acceptance",
  deliverySummary: "{{deliveries}} deliverables · {{verification}} checks",
  noDeliveries: "No verified deliverables yet",
  artifact: "Artifact #{{number}} · {{kind}}",
  kind: {
    file: "File",
    code_diff: "Code change",
    test_result: "Test result",
  },
  source: "Source: {{source}}",
  acceptance: {
    passed: "Accepted",
    failed: "Not accepted",
    manual_review: "Manual review required",
  },
  evidence: "Evidence: {{ids}}",
  reassignImplementation: "Reassign implementation",
  reassignAcceptanceAgent: "Reassign acceptance agent",
  reassignAcceptance: "Reassign acceptance",
  interveneAndContinue: "Intervene and continue",
  timelineTitle: "Collaboration timeline",
  eventCount: "{{count}} events",
  timeline: {
    started: "{{role}} started",
    handedOff: "{{role}} handed off",
    waiting: "{{role}} is waiting",
    evidencePublished: "{{role}} published evidence",
    acceptancePassed: "Final acceptance passed",
    acceptancePending: "Final acceptance pending",
  },
  workspace: {
    eyebrow: "Multi-agent collaboration",
    taskFallback: "Collaboration task",
    noProject: "No linked project",
    configure: "Collaboration settings",
    close: "Close collaboration dashboard",
    roles: "Collaboration roles",
    waitingCreate: "Waiting to create task",
    active: "Collaboration in progress",
    waitingStart: "Waiting to start",
    roleLabels: {
      coordinator: "Coordinator",
      implementer: "Implementation",
      tester: "Testing",
      reviewer: "Review",
    },
    unassignedStatus: "Not assigned",
    pendingCreate: "Pending creation",
    waitingBrief: "Waiting for task brief",
    waitingCoordinator: "Waiting for coordinator assignment",
    leaveUnassigned: "Leave unassigned",
    progress: "Collaboration progress",
    rolesSaved: "Role assignments saved",
    sendFirstBrief: "Send the first task brief to the coordinator",
    userStarted: "Collaboration started by the user",
    coordinatorPlans: "Coordinator breaks down the task for your confirmation",
    executionFlow: "Implementation, testing, and review run as needed",
    draftHint:
      "The first task message creates a recoverable collaboration task. Settings and the project folder are preserved.",
    activeHint:
      "The lead agent advances collaboration in the task conversation. Use this dashboard only to view status or make manual adjustments.",
    start: "Start collaboration",
    openCoordinatorTask: "Open coordinator task conversation",
    openTask: "Open task conversation",
  },
  dialog: {
    presets: {
      coordinator: {
        role: "Project lead",
        responsibility:
          "Define goals, responsibilities and acceptance criteria; synthesize results. The platform dispatches roles.",
      },
      researcher: {
        role: "Research",
        responsibility:
          "Find and verify primary sources; record dates, evidence and open questions.",
      },
      analyst: {
        role: "Analysis",
        responsibility:
          "Compare evidence and options; separate facts from inference and explain conclusions and risks.",
      },
      designer: {
        role: "Design",
        responsibility:
          "Develop a plan from requirements and constraints; explain structure, tradeoffs and implementation advice.",
      },
      writer: {
        role: "Writing",
        responsibility:
          "Draft content from evidence and an outline; identify citations and open questions, and deliver the requested document.",
      },
      implementer: {
        role: "Implementation",
        responsibility:
          "Carry out the plan and real operations, file or code changes; deliver results and verification records.",
      },
      tester: {
        role: "Testing",
        responsibility:
          "Check results against acceptance criteria; report passes, failures and reproduction steps.",
      },
      reviewer: {
        role: "Review and acceptance",
        responsibility:
          "Independently verify deliverables, sources and criteria; report conclusions and required corrections.",
      },
    },
    setupHint:
      "Choose roles and agents. Responsibilities and shared context are filled in automatically.",
    advanced: "Advanced settings",
    customRole: "Custom role",
    editDetails: "Adjust responsibilities and context",
    autoAccess: "Automatic (recommended)",
    accessHint:
      "Access follows the execution device and linked project. Read/write authority still follows task permissions.",
    contextHint:
      "The task brief is always shared. These options control transferred materials, not the agent’s filesystem authority.",
    orderHint:
      "Roles hand off in order by default. Set prerequisites only for parallel branches or joins.",
    accessSummary: "Workspace access",
    sources: {
      task: "Task brief",
      project: "Project materials",
      handoffs: "Prior handoffs",
      artifacts: "Deliverables and verification",
    },
    resetPreset: "Restore role defaults",
    currentUnavailable: "This agent is unavailable. Choose another agent.",
    enable: "Enable collaboration",
    completeTeam:
      "Choose at least two distinct agents and complete every role and responsibility.",
    defaultRoles: {
      coordinator: {
        role: "Project lead",
        responsibility: "Plan, coordinate, and accept",
        context: "All context",
      },
      implementer: {
        role: "Implementation",
        responsibility: "Implement and deliver",
        context: "Task brief and project files",
      },
      tester: {
        role: "Testing",
        responsibility: "Test and verify",
        context: "Task brief and deliverables",
      },
    },
    noProject: "No linked project",
    assignAgentError: "Assign an agent to at least one role.",
    invalidDependencies: "Collaboration dependencies are invalid.",
    newRole: "New role",
    taskContext: "Task brief",
    title: "Multi-agent collaboration",
    planFallback: "Collaboration plan for the current task",
    close: "Close",
    linkedProject: "Linked project",
    roleSettings: "Collaboration role settings",
    columns: {
      role: "Role",
      agent: "Agent",
      responsibility: "Responsibility",
      context: "Shared context",
      dependencies: "Prerequisite roles",
      workspace: "Workspace access",
    },
    role: "Role",
    roleFallback: "Collaboration role",
    agentLabel: "{{role}} agent",
    leaveUnassigned: "Leave unassigned",
    responsibilityLabel: "{{role}} responsibility",
    contextLabel: "{{role}} shared context",
    dependenciesLabel: "{{role}} prerequisite roles",
    dependenciesTitle:
      "Select multiple roles. With no dependencies the list remains serial; once dependencies are set, roles without dependencies start in parallel.",
    unnamedRole: "Unnamed role",
    workspaceLabel: "{{role}} workspace access method",
    localDirect: "Local direct access",
    runtimeDevice: "Agent device",
    remoteMapping: "Remote mapping",
    officeBridge: "Office workspace (direct read/write)",
    evidenceBundle: "Read-only evidence bundle",
    remoteMappingLabel: "{{role}} remote workspace mapping",
    remoteMappingPlaceholder: "Remote directory, git reference, or shared path",
    removeRole: "Remove role",
    dagHint:
      "Prerequisite roles support multiple selections. Independent roles run in parallel, and a join waits for every branch to succeed. Leave all dependencies empty to retain serial order.",
    addRole: "Add role",
    taskBrief: "Task brief",
    taskBriefPlaceholder:
      "Enter the task brief... (Shift+Enter for a new line)",
    startHint:
      "Confirm the roles, then send the task brief to start collaboration",
    sendAndStart: "Send and start",
  },
  shell: {
    scheduleSucceeded:
      'Scheduled task "{{name}}" completed. Its result is in the conversation.',
    scheduleFinished: 'Scheduled task "{{name}}" finished: {{status}}',
    openTaskFirst: "Open a task first.",
    addedToTask: "Added to the current task input.",
    chooseExistingProjectFolder: "Choose an existing project folder",
    useThisFolder: "Use this folder",
    createProjectFolderFailed: "Couldn't create the project folder.",
    planFallback: "Collaboration plan for the current task",
    linkedProjectFallback: "Linked project",
    settingsSaved:
      "Collaboration settings saved. Open the task and send its brief.",
    saveSettingsFailed: "Couldn't save collaboration settings.",
    sendBriefFirst:
      "Send the coordinator the first task brief to create a recoverable collaboration task.",
    startFailed: "Couldn't start collaboration.",
    readSettingsFailed: "Couldn't read the collaboration task settings.",
  },
  protocol: {
    officeBridge: "Office workspace (direct read/write)",
    remoteMapping: "Remote mapping ({{workspace}})",
    remoteMappingUnconfigured: "Remote mapping (not configured)",
    officeBridgeNeedsProject:
      "{{role}} selected the Office workspace, but the task is not linked to an Office project. Select a project before starting collaboration.",
    officeBridgeUnsupported:
      "{{role}}'s remote agent has not confirmed Office workspace support. Probe the connection on the Agents page or use a read-only evidence bundle.",
    evidenceBundleNeedsProject:
      "{{role}} uses the read-only evidence bundle, but this task has no linked local project folder. Choose a project before starting collaboration.",
    localNeedsDirect:
      "{{role}} is a local agent. Use local direct access to read the project folder.",
    remoteMappingRequired:
      "{{role}} uses remote mapping, but no remote directory, git reference, or shared workspace was provided.",
    remoteCannotUseLocal:
      "{{role}} is a remote agent and cannot directly access the local project folder. Use remote mapping or the read-only evidence bundle.",
    evidenceBundleReadOnly:
      "{{role}} needs to deliver implementation, but a remote read-only evidence bundle cannot write to the local project. Assign a local agent or configure remote mapping.",
    implementationReadOnly:
      "{{role}} is an implementation role, but the collaboration is read-only and cannot create or modify files. Change this run to Auto or Full access before restarting collaboration.",
  },
} as const;
