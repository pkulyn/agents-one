import type { Policy, Project, Runtime } from "./mobile-api";

export const policyLabels: Record<Policy["mode"], string> = {
  desktop_analysis: "Read-only",
  desktop_auto: "Autonomous",
  desktop_execute: "Desktop execution",
  desktop_full_access: "Full access",
  inspect: "Inspect",
  project_write: "Project write",
};

export interface Catalog {
  runtimes: Runtime[];
  projects: Project[];
  policies: Policy[];
}

export function eligiblePolicies(
  catalog: Catalog,
  action: "create" | "advance",
): Policy[] {
  return catalog.policies.filter(
    (policy) =>
      policy.enforced &&
      policy.allowedActions.includes(action) &&
      catalog.runtimes.some(
        (runtime) =>
          runtime.id === policy.runtimeId &&
          runtime.allowedActions.includes(action),
      ) &&
      (!policy.projectId ||
        catalog.projects.some(
          (project) =>
            project.id === policy.projectId &&
            project.allowedExecutionPolicyIds.includes(policy.id),
        )),
  );
}
