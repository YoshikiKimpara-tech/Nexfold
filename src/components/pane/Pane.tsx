import clsx from "clsx";
import { useTabsStore, type PaneId } from "../../stores/tabsStore";
import { ChatView } from "../chat/ChatView";
import { PreviewOverlay } from "../dialogs/PreviewOverlay";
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

  const activeTab = pane.tabs.find((t) => t.id === pane.activeTabId) ?? pane.tabs[0];
  const isChat = activeTab.kind === "chat";

  return (
    <div
      className={clsx("pane", { "inactive-pane": !isActive })}
      onMouseDownCapture={() => setActivePane(paneId)}
    >
      <TabBar paneId={paneId} />
      {isChat && activeTab.chatId ? (
        <ChatView chatId={activeTab.chatId} />
      ) : (
        // タブバーの下の領域。ペイン内プレビュー (設定 previewMode=pane) はここに重ねる
        <div className="pane-content">
          <PathBar paneId={paneId} />
          <FileList paneId={paneId} tabId={pane.activeTabId} />
          <PreviewOverlay host="pane" paneId={paneId} />
        </div>
      )}
    </div>
  );
}
