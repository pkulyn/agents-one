import { useEffect, useMemo, useState } from "react";
import type { OwnerApi, Runtime } from "./mobile-api";
import { AgentAvatar } from "../../../src/renderer/src/components/common/AgentAvatar";
import defaultOneAvatar from "../../../resources/one-avatar.png";
import { usePreferences } from "./preferences";

type AvatarImages = ReadonlyMap<string, string>;

export function useRuntimeAvatars(
  api: OwnerApi,
  connected: boolean,
  runtimes: Runtime[],
  runtimeIds: string[],
): AvatarImages {
  const selection = JSON.stringify(
    runtimes.flatMap(({ id, avatar, allowedActions }) =>
      avatar && allowedActions.includes("read") && runtimeIds.includes(id)
        ? [[id, avatar]]
        : [],
    ),
  );
  const [images, setImages] = useState<{
    api: OwnerApi;
    selection: string;
    loaded: Map<string, string>;
  }>();
  const empty: AvatarImages = useMemo(() => new Map(), []);
  useEffect(() => {
    if (!connected) return;
    const controller = new AbortController();
    const wanted: [string, string][] = JSON.parse(selection);
    if (!wanted.length) return;
    const loaded = new Map<string, string>();
    for (const [id, avatar] of wanted) {
      void api
        .runtimeAvatar(id, avatar, controller.signal)
        .then((src) => {
          if (controller.signal.aborted) return;
          loaded.set(id, src);
          setImages({ api, selection, loaded: new Map(loaded) });
        })
        .catch(() => {
          // Older services or missing images use the same local fallback.
        });
    }
    return () => controller.abort();
  }, [api, connected, selection]);
  return images?.api === api && images.selection === selection
    ? images.loaded
    : empty;
}

export function RuntimeAvatar({
  runtime,
  name,
  src,
}: {
  runtime?: Runtime;
  name: string;
  src?: string;
}): React.JSX.Element {
  const [failed, setFailed] = useState(false);
  return (
    <span className="runtime-avatar" aria-hidden="true">
      {src && !failed ? (
        <img src={src} alt="" onError={() => setFailed(true)} />
      ) : runtime?.kind === "one" ? (
        <img src={defaultOneAvatar} alt="" />
      ) : (
        <AgentAvatar
          size={24}
          runtime={{
            name,
            kind: runtime?.kind,
            color: runtime?.color,
            location: runtime?.category === "web" ? "local" : runtime?.category,
          }}
        />
      )}
    </span>
  );
}

export function RuntimeIdentity({
  runtime,
  fallback,
  images,
}: {
  runtime?: Runtime;
  fallback: string;
  images: AvatarImages;
}): React.JSX.Element {
  const { t } = usePreferences();
  const name = runtime?.name ?? t(fallback);
  const src = runtime ? images.get(runtime.id) : undefined;
  return (
    <span className="runtime-identity">
      <RuntimeAvatar key={src} src={src} name={name} runtime={runtime} />
      <span>{name}</span>
    </span>
  );
}
