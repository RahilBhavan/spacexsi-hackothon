import { Route, Routes } from "react-router-dom";
import { Landing } from "./Landing";
import { CustomerApp } from "./customer/CustomerApp";
import { OpsApp } from "./ops/OpsApp";
import { CrewView } from "./ops/CrewView";
import { CadSim } from "./cad/CadSim";

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/customer/*" element={<CustomerApp />} />
      <Route path="/ops/*" element={<OpsApp />} />
      <Route path="/crew" element={<CrewView />} />
      <Route path="/cad-sim" element={<CadSim />} />
      <Route path="*" element={<Landing />} />
    </Routes>
  );
}
