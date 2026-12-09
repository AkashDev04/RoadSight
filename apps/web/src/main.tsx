import React from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import AppShell from "./AppShell";
import "./styles.css";
import "./styles/tokens.css";
import "./styles/shell.css";
import "./styles/ui.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode><AppShell /></React.StrictMode>,
);
