import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initNativeShell } from "./native";
import { initI18n } from "./i18n";
import "./style.css";

// Язык браузера (или сохранённый выбор) до первого рендера.
initI18n();

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Splash исчезает после первого кадра React (fade-out 300 мс внутри плагина).
requestAnimationFrame(() => {
  void initNativeShell();
});
