import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ReminderPopup } from "./reminders/ReminderPopup";
import "./styles/variables.css";
import "./styles/global.css";

// リマインダーの小窓 (別ウィンドウ) は Rust が window.__NEXFOLD_REMINDER__ を入れて同じバンドルを開く。
// そのときはアプリ本体ではなく小窓の中身だけを描画する
const reminder = window.__NEXFOLD_REMINDER__;

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{reminder ? <ReminderPopup payload={reminder} /> : <App />}</React.StrictMode>,
);
