// design-owner: client:Firebreak because fictional prototype product identity; rules in docs/DESIGN.md.
import { useCallback, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { usePoll } from "../hooks";
import { SignedOut, Toast, TopBar } from "../components/ui";
import { OpsBoard } from "./OpsBoard";
import { FleetView } from "./FleetView";
import { IncidentDetail } from "./IncidentDetail";

export type Notify = (message: string, tone?: "error" | "info") => void;

export function OpsApp() {
  const session = usePoll<any>("/api/session", 60000);
  const board = usePoll<any>("/api/ops/board", 1500);
  const [toast, setToast] = useState<{ msg: string; tone: "error" | "info" } | null>(null);
  const notify: Notify = useCallback((msg, tone = "error") => setToast({ msg, tone }), []);
  const clear = useCallback(() => setToast(null), []);
  if (board.error) return <SignedOut error={board.error} />;
  return (
    <>
      <TopBar
        area="Operations"
        user={session.data?.user}
        nav={[
          ["/ops", "Board"],
          ["/ops/fleet", "Fleet map"],
          ["/cad-sim", "CAD simulator"],
        ]}
      />
      <Routes>
        <Route index element={board.data ? <OpsBoard board={board.data} refresh={board.refresh} onError={notify} /> : <div className="page muted">Loading board…</div>} />
        <Route path="fleet" element={<FleetView onError={notify} />} />
        <Route path="incidents/:id" element={<IncidentDetail onError={notify} />} />
      </Routes>
      <Toast message={toast?.msg ?? null} tone={toast?.tone} onClose={clear} />
    </>
  );
}
