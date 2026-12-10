import { createRoot } from "react-dom/client";
import { MobileWeb } from "./MobileWeb";
import { takeInvitation } from "./invitation";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <MobileWeb invitation={takeInvitation(window.location, window.history)} />,
);
