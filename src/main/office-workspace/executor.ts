import {
  OFFICE_WORKSPACE_PROTOCOL_VERSION,
  type OfficeWorkspaceFileRequest,
  type OfficeWorkspaceGrant,
  type OfficeWorkspaceProcessControlRequest,
  type OfficeWorkspaceProcessOutputRequest,
  type OfficeWorkspaceProcessStartRequest,
  type OfficeWorkspaceRequest,
  type OfficeWorkspaceResult,
} from "../../shared/office-workspace";
import type { OfficeWorkspaceFileService } from "./file-service";
import type { OfficeWorkspaceProcessService } from "./process-service";

export interface OfficeWorkspaceRuntimeServices {
  files: OfficeWorkspaceFileService;
  processes: OfficeWorkspaceProcessService;
}

/** Dispatch one pulled Office operation to its local executor. */
export class OfficeWorkspaceExecutor {
  constructor(private readonly services: OfficeWorkspaceRuntimeServices) {}

  async execute(
    grant: OfficeWorkspaceGrant,
    request: OfficeWorkspaceRequest,
  ): Promise<OfficeWorkspaceResult> {
    switch (request.operation) {
      case "workspace.process.start":
        return this.services.processes.start(
          grant,
          request as OfficeWorkspaceProcessStartRequest,
        );
      case "workspace.process.output":
        return this.services.processes.output(
          grant,
          request as OfficeWorkspaceProcessOutputRequest,
        );
      case "workspace.process.cancel":
      case "workspace.process.release":
        return this.services.processes.control(
          grant,
          request as OfficeWorkspaceProcessControlRequest,
        );
      case "workspace.git.read":
      case "workspace.git.write":
        return {
          protocolVersion: OFFICE_WORKSPACE_PROTOCOL_VERSION,
          requestId: request.requestId,
          status: "denied",
          summary:
            "Structured Git is not enabled yet; use the granted process scope or a supported file operation.",
        };
      case "workspace.list":
      case "workspace.read":
      case "workspace.search":
      case "workspace.write":
      case "workspace.move":
      case "workspace.delete":
      case "workspace.deliver":
        return this.services.files.execute(
          grant,
          request as OfficeWorkspaceFileRequest,
        );
    }
  }
}
