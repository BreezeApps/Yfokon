import React from "react";
import ReactDOM from "react-dom/client";
import { Root } from "@platform/Root";
import { LoadingProvider } from "./Hooks/useLoadingScreen";

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <LoadingProvider >
      <Root />
    </LoadingProvider>
  </React.StrictMode>
);
