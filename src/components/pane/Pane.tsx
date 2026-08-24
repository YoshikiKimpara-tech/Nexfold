import clsx from "clsx";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import { FileList } from "../filelist/FileList";
import { PathBar } from "./PathBar";
import { TabBar } from "./TabBar";

interface Props {
  paneId: PaneId;
}

export function Pane({ paneId }: Props) {
  const pane = useTabsStore((s) => s.panes[paneId]);
  const isActive = useTabsStore((s) => s.activePaneId === paneId);
  const setActivePane = useTabsStore((s) => s.setActivePane);

  return (
    <div
      className={clsx("pane", { "inactive-pane": !isActive })}
      onMouseDownCapture={() => setActivePane(paneId)}
    >
      <TabBar paneId={paneId} />
      <PathBar paneId={paneId} />
      <FileList paneId={paneId} tabId={pane.activeTabId} />
    </div>
  );
}
