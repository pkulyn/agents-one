import type { RuntimeModelOption } from "../../../../shared/runtime-commands";

/**
 * Desktop-local model presentation preference. It never writes Runtime
 * configuration: the remote Host remains the authority for which models
 * exist, while the user decides which ones are offered in conversations and
 * in what order.
 */
export interface RuntimeModelPreferences {
  order: string[];
  disabled: string[];
}

const EMPTY_PREFERENCES: RuntimeModelPreferences = { order: [], disabled: [] };

function storageKey(runtimeId: string, scope: string): string {
  return "agents-one:models:" + JSON.stringify([scope, runtimeId]);
}

/**
 * Model IDs are only unique inside one Runtime definition. Include the
 * connection identity so same-named local Runtimes and paired devices cannot
 * leak their model preferences into each other.
 */
export function runtimeModelPreferenceScope(runtime: {
  id: string;
  location: string;
  config: {
    endpoint?: string;
    connect?: { deviceId?: string; runtimeId?: string };
  };
}): string {
  return JSON.stringify([
    runtime.location,
    runtime.config.connect?.deviceId || runtime.config.endpoint || "",
    runtime.config.connect?.runtimeId || "",
    runtime.id,
  ]);
}

export function readRuntimeModelPreferences(
  runtime: Parameters<typeof runtimeModelPreferenceScope>[0],
): RuntimeModelPreferences {
  try {
    const raw = localStorage.getItem(
      storageKey(runtime.id, runtimeModelPreferenceScope(runtime)),
    );
    if (!raw) return EMPTY_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<RuntimeModelPreferences>;
    const order = Array.isArray(parsed.order)
      ? parsed.order.filter((item): item is string => typeof item === "string")
      : [];
    const disabled = Array.isArray(parsed.disabled)
      ? parsed.disabled.filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    return { order, disabled };
  } catch {
    return EMPTY_PREFERENCES;
  }
}

export function saveRuntimeModelPreferences(
  runtime: Parameters<typeof runtimeModelPreferenceScope>[0],
  preferences: RuntimeModelPreferences,
): void {
  try {
    localStorage.setItem(
      storageKey(runtime.id, runtimeModelPreferenceScope(runtime)),
      JSON.stringify(preferences),
    );
  } catch {
    /* The current session still reflects the change when storage is blocked. */
  }
}

/**
 * Return catalog order with the user's ordering applied. Models that appeared
 * after the preference was saved keep their catalog position after known
 * models, so an updated Host catalogue never loses entries.
 */
export function orderRuntimeModels(
  models: RuntimeModelOption[],
  preferences: RuntimeModelPreferences,
): RuntimeModelOption[] {
  if (!preferences.order.length) return [...models];
  const positions = new Map(
    preferences.order.map((id, index) => [id, index] as const),
  );
  return models
    .map((model, index) => ({ model, index }))
    .sort((left, right) => {
      const leftPosition = positions.get(left.model.id);
      const rightPosition = positions.get(right.model.id);
      if (leftPosition === undefined && rightPosition === undefined) {
        return left.index - right.index;
      }
      if (leftPosition === undefined) return 1;
      if (rightPosition === undefined) return -1;
      return leftPosition - rightPosition;
    })
    .map((entry) => entry.model);
}

/**
 * Apply disablement to a model catalogue used by a conversation. `keepModelId`
 * stays visible even when disabled: an active session must still show the
 * model it is actually running, rather than silently claiming a different one.
 */
// @lat: [[agent-onboarding#Remote connection profiles#Model list and preferences]]
export function applyRuntimeModelPreferences(
  models: RuntimeModelOption[],
  runtime: Parameters<typeof runtimeModelPreferenceScope>[0],
  keepModelId?: string,
): RuntimeModelOption[] {
  const preferences = readRuntimeModelPreferences(runtime);
  const disabled = new Set(preferences.disabled);
  return orderRuntimeModels(models, preferences).filter(
    (model) => !disabled.has(model.id) || model.id === keepModelId,
  );
}
