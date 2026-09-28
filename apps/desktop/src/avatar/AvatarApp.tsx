import { useEffect, useRef, useState } from "react";
import type { Snapshot } from "@ainad/contracts";
import { desktop } from "../bridge";
import { AvatarScene } from "./AvatarScene";
import { avatarStateFor, type AvatarState } from "./state";
import "./avatar.css";

const HOLD_TO_TALK_DELAY_MS = 160;

interface HoldSession {
  pointerId: number;
  timer: number;
  started: boolean;
  startOperation: Promise<void> | null;
}

function canStartRecording(snapshot: Snapshot | null) {
  return (
    !!snapshot?.speech &&
    !["initializing", "recording", "transcribing", "parsing"].includes(
      snapshot.stage,
    )
  );
}

export function AvatarApp() {
  const [state, setState] = useState<AvatarState>("idle");
  const [currentSnapshot, setCurrentSnapshot] = useState<Snapshot | null>(null);
  const [continuing, setContinuing] = useState(false);
  const latestSnapshot = useRef<Snapshot | null>(null);
  const hold = useRef<HoldSession | null>(null);
  const suppressRestoreUntil = useRef(0);

  function reportError() {
    setState("error");
  }

  function beginHold(pointerId: number) {
    if (hold.current || !canStartRecording(latestSnapshot.current)) return;
    const session: HoldSession = {
      pointerId,
      timer: 0,
      started: false,
      startOperation: null,
    };
    session.timer = window.setTimeout(() => {
      if (hold.current !== session) return;
      session.started = true;
      session.startOperation = desktop.start("auto");
      void session.startOperation.catch(reportError);
    }, HOLD_TO_TALK_DELAY_MS);
    hold.current = session;
  }

  function finishHold(pointerId: number, commit: boolean) {
    const session = hold.current;
    if (!session || session.pointerId !== pointerId) return;
    hold.current = null;
    window.clearTimeout(session.timer);
    if (!session.started || !session.startOperation) return;
    suppressRestoreUntil.current = Date.now() + 600;
    void (async () => {
      try {
        await session.startOperation;
        if (commit) await desktop.stop();
        else await desktop.cancel();
      } catch {
        reportError();
      }
    })();
  }

  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    void (async () => {
      unsubscribe = await desktop.subscribe(
        (nextSnapshot: Snapshot) => {
          if (!disposed) {
            latestSnapshot.current = nextSnapshot;
            setCurrentSnapshot(nextSnapshot);
            setState(avatarStateFor(nextSnapshot));
          }
        },
        () => {
          if (!disposed) setState("error");
        },
      );
      const current = await desktop.snapshot();
      if (!disposed) {
        latestSnapshot.current = current;
        setCurrentSnapshot(current);
        setState(avatarStateFor(current));
      }
    })().catch(() => setState("error"));
    return () => {
      disposed = true;
      const session = hold.current;
      hold.current = null;
      if (session) {
        window.clearTimeout(session.timer);
        if (session.started) void desktop.cancel();
      }
      unsubscribe?.();
    };
  }, []);

  return (
    <main
      className="avatar"
      data-state={state}
      aria-label={`aiNad ${state}. Hold to talk or double-click to restore.`}
      title="Hold to talk · Double-click to restore aiNad"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        beginHold(event.pointerId);
      }}
      onPointerUp={(event) => finishHold(event.pointerId, true)}
      onPointerCancel={(event) => finishHold(event.pointerId, false)}
      onLostPointerCapture={(event) => finishHold(event.pointerId, false)}
      onDoubleClick={() => {
        if (Date.now() >= suppressRestoreUntil.current)
          void desktop.restoreFullMode();
      }}
    >
      <AvatarScene state={state} />
      {currentSnapshot?.stage === "waiting_for_user" && (
        <section
          className="avatar-prompt"
          aria-live="polite"
          onPointerDown={(event) => event.stopPropagation()}
          onPointerUp={(event) => event.stopPropagation()}
        >
          <p>{currentSnapshot.message}</p>
          <button
            type="button"
            disabled={continuing}
            onClick={() => {
              setContinuing(true);
              void desktop
                .resumeAutomation()
                .catch(reportError)
                .finally(() => setContinuing(false));
            }}
          >
            {continuing ? "Checking…" : "Continue"}
          </button>
        </section>
      )}
      <div
        className="avatar-status"
        title="Drag to move aiNad"
        onPointerDown={(event) => {
          event.stopPropagation();
          void desktop.startAvatarDrag();
        }}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <i />
        <span>{state.replaceAll("-", " ")}</span>
      </div>
    </main>
  );
}
