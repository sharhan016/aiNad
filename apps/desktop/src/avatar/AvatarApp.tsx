import { useEffect, useState } from "react";
import type { Snapshot } from "@ainad/contracts";
import { desktop } from "../bridge";
import { AvatarScene } from "./AvatarScene";
import { avatarStateFor, type AvatarState } from "./state";
import "./avatar.css";

export function AvatarApp() {
  const [state, setState] = useState<AvatarState>("idle");

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      unsubscribe = await desktop.subscribe(
        (snapshot: Snapshot) => {
          if (!disposed) setState(avatarStateFor(snapshot));
        },
        () => {
          if (!disposed) setState("error");
        },
      );
      const snapshot = await desktop.snapshot();
      if (!disposed) setState(avatarStateFor(snapshot));
    })().catch(() => setState("error"));
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, []);

  return (
    <main
      className="avatar"
      data-state={state}
      aria-label={`aiNad ${state}. Double-click to restore.`}
      title="Double-click to restore aiNad"
      onDoubleClick={() => void desktop.restoreFullMode()}
    >
      <AvatarScene state={state} />
      <div className="avatar-status" aria-hidden="true">
        <i />
        <span>{state.replaceAll("-", " ")}</span>
      </div>
    </main>
  );
}
