import { createRoot } from "react-dom/client";
import App from "./App";
import Lock from "./Lock";
import "./ads.css";
createRoot(document.getElementById("root")!).render(<Lock><App /></Lock>);
