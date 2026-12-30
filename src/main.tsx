import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ReaderApp } from "@/components/reader/reader-app";
import "@/styles.css";

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <ReaderApp />
    </StrictMode>,
  );
}
