import type {
  AgentRuntimeKind,
  AgentRuntimeLocation,
} from "../../../../shared/agent-runtimes";
import { LocalAgentGlyph, OneAgentGlyph } from "../AgentTypeGlyphs";
import ProfileAvatar from "./ProfileAvatar";
import piLogo from "../../assets/agents/pi.svg";
import claudeLogo from "../../assets/logos/claude-color.svg";
import antigravityLogo from "../../assets/logos/gemini-color.svg";
import codexLogo from "../../assets/logos/openai.svg";
import opencodeLogo from "../../assets/logos/opencode.svg";

const COLORED_LOGOS: Partial<Record<AgentRuntimeKind, string>> = {
  pi: piLogo,
  "claude-code": claudeLogo,
  antigravity: antigravityLogo,
};

const MASK_LOGOS: Partial<Record<AgentRuntimeKind, string>> = {
  codex: codexLogo,
  opencode: opencodeLogo,
};

export interface AgentAvatarRuntime {
  kind?: AgentRuntimeKind;
  location?: AgentRuntimeLocation;
  avatar?: string | null;
  name: string;
  color?: string | null;
}

interface AgentAvatarProps {
  runtime: AgentAvatarRuntime;
  size?: number;
}

/**
 * One provider-mark resolver shared by agent settings, chat transcript rows,
 * conversation history and session tabs. A custom avatar always wins; without
 * one, the Runtime kind selects the official product mark instead of a
 * generic letter or bot icon.
 */
export function AgentAvatar({
  runtime,
  size = 20,
}: AgentAvatarProps): React.JSX.Element {
  const dimension = { width: size, height: size };
  if (runtime.avatar) {
    return (
      <img
        src={runtime.avatar}
        alt={runtime.name}
        className="agent-default-avatar"
        style={dimension}
      />
    );
  }
  if (!runtime.kind) {
    return (
      <ProfileAvatar
        name={runtime.name}
        color={runtime.color}
        avatar={runtime.avatar}
        size={size}
      />
    );
  }
  if (runtime.kind === "one") {
    return <OneAgentGlyph size={size} />;
  }
  if (runtime.kind === "pi" && runtime.location === "remote") {
    return (
      <span
        className="agent-avatar-pi"
        aria-hidden="true"
        style={{ ...dimension, fontSize: Math.round(size * 0.78) }}
      >
        π
      </span>
    );
  }
  const colored = COLORED_LOGOS[runtime.kind];
  if (colored) {
    return (
      <img
        src={colored}
        alt=""
        className="agent-default-avatar agent-default-avatar--contain"
        style={dimension}
      />
    );
  }
  if (MASK_LOGOS[runtime.kind]) {
    return (
      <span
        aria-hidden="true"
        className={`agent-avatar-mask is-${runtime.kind}`}
        style={dimension}
      />
    );
  }
  if (runtime.location === "local") {
    return <LocalAgentGlyph size={size} />;
  }
  // Products without a bundled official mark keep the profile letter/colour
  // instead of a generic cloud icon, preserving the visible agent name.
  return (
    <ProfileAvatar
      name={runtime.name}
      color={runtime.color}
      avatar={runtime.avatar}
      size={size}
    />
  );
}
