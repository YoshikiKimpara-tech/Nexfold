import { useSettingsStore } from "../../stores/settingsStore";
import { Pane } from "./Pane";

export function PaneContainer() {
  const layout = useSettingsStore((s) => s.layout);
  return (
    <div className="pane-container">
      <Pane paneId="left" />
      {layout === "dual" && <Pane paneId="right" />}
    </div>
  );
}
