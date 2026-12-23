import { useEffect, useRef } from "react";
import { cancelPending, getRev, peekBoard, subscribeSaveState, subscribeWipe } from "../services/persistence.js";
import { startSync } from "../services/syncChannel.js";

// Cross-tab sync and persistence glue for useBoard: keeps the sync channel started (before the
// save effect below, so this tab's first write can be announced), publishes every successful
// write's revision, forwards wipes, and saves the board whenever it changes — except the board
// another tab just handed us, which is already saved. Adoption itself (applyRemote) stays in
// useBoard, where the undo stack it must push onto lives.
export function useBoardSync({ board, adopted, persist, applyRemote }) {
  const syncRef = useRef(null);

  useEffect(() => {
    const sync = startSync({ onRemote: applyRemote });
    syncRef.current = sync;
    return () => {
      sync.stop();
      syncRef.current = null;
    };
  }, [applyRemote]);

  // Every successful write is announced, not just the ones the save effect makes: a retry after a
  // failed save (`retrySave`) also makes this tab the newest writer, and the other tabs must hear it.
  const published = useRef(0);
  useEffect(() => subscribeSaveState((state) => {
    if (!state.ok || state.rev <= published.current) return;
    published.current = state.rev;
    syncRef.current?.publish(state.rev);
  }), []);

  // A board removed here (an expired board, or a quarantine the user discarded) is removed for the
  // other tabs too, straight away.
  useEffect(() => subscribeWipe(() => syncRef.current?.publishWipe()), []);

  // A board that came from another tab is already saved: writing it back would only start a ping-pong
  // between the tabs. A quarantined board is never overwritten either, and neither are the arts that
  // the load had to leave out until the user has seen them.
  // Two supersession guards on the skip paths:
  // - returning to the adopted board (e.g. Undo) cancels any failed pending write, or a later retry
  //   would resurrect the undone commit over the adopted board;
  // - the mount run persists the loaded board (normalizing storage, establishing "last saved"),
  //   UNLESS storage advanced past the loaded revision while this tab was starting — then the
  //   stored board is adopted instead of being overwritten by the stale loaded copy.
  const initialRev = useRef(getRev());
  const saveStarted = useRef(false);
  useEffect(() => {
    if (board === adopted.current) { cancelPending(); return; }
    if (!saveStarted.current) {
      saveStarted.current = true;
      const rev = getRev();
      if (rev > initialRev.current) {
        const { document } = peekBoard();
        if (document) {
          applyRemote({ board: document, rev: document.rev ?? rev, label: "another tab" });
          return;
        }
      }
    }
    persist();
  }, [board, persist, adopted, applyRemote]);
}
