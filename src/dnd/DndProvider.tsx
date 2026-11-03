import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  type Modifier,
} from "@dnd-kit/core";
import { getEventCoordinates } from "@dnd-kit/utilities";
import { ArrowUpDown, Copy, ExternalLink, FolderOpen, MoveRight, Paperclip, Pin } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { appConfirm } from "../stores/uiStore";
import { openFileDefault, transferItems } from "../actions/fileActions";
import { ja } from "../i18n/ja";
import { startOsDrag } from "../ipc/commands";
import { useChatStore } from "../stores/chatStore";
import { useDirectoryStore } from "../stores/directoryStore";
import { useFavoritesStore } from "../stores/favoritesStore";
import { useFileOpsStore } from "../stores/fileOpsStore";
import { useSettingsStore } from "../stores/settingsStore";
import { useTabsStore, type PaneId } from "../stores/tabsStore";
import { useUiStore } from "../stores/uiStore";

export type DragData =
  // tabId はペインの行から。検索結果など view を持たない発生源は paths/dirPaths を直接渡す
  | { kind: "file"; path: string; tabId?: string; paths?: string[]; dirPaths?: string[] }
  | { kind: "favorite"; path: string; isDir: boolean; fromFavorites?: boolean }
  | { kind: "favGroup"; group: string }
  | { kind: "tab"; tabId: string; paneId: PaneId; label: string };

export interface DropData {
  type: "list" | "dir" | "tab" | "tabbar" | "fav" | "group" | "split" | "chat";
  dir?: string;
  paneId?: PaneId;
  tabId?: string;
  /** type=chat: 添付先のチャットID */
  chatId?: string;
  /** type=group: 移動先グループ名 (null=グループなしへ) */
  group?: string | null;
  /** type=fav かつお気に入り一覧の項目のとき: 並び替えの挿入先 */
  favPath?: string;
  /** type=split: 分割方向 (row=右に分割 / column=下に分割) */
  splitDirection?: "row" | "column";
}

function parentDir(p: string): string {
  return p.slice(0, p.lastIndexOf("\\")) || p;
}

/** ドロップ先要素の下半分にポインタがあるか(お気に入り並び替えの前/後判定) */
function pointerInLowerHalf(e: DragMoveEvent | DragEndEvent): boolean {
  const coords = e.activatorEvent ? getEventCoordinates(e.activatorEvent) : null;
  const rect = e.over?.rect;
  if (!coords || !rect) return false;
  return coords.y + e.delta.y > rect.top + rect.height / 2;
}

// DragOverlay はドラッグ元要素の左上が基準になるため、バッジをカーソルの右下に追従させる
const followCursor: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  if (!draggingNodeRect || !activatorEvent) return transform;
  const coords = getEventCoordinates(activatorEvent);
  if (!coords) return transform;
  return {
    ...transform,
    x: transform.x + (coords.x - draggingNodeRect.left) + 12,
    y: transform.y + (coords.y - draggingNodeRect.top) + 16,
  };
};

// 行・タブなど「具体的な」ターゲットを、それを包むリスト/タブバーより優先する
const collisionDetection: CollisionDetection = (args) => {
  const within = pointerWithin(args);
  const pool = within.length ? within : rectIntersection(args);
  const typeOf = (c: (typeof pool)[number]) =>
    (c.data?.droppableContainer?.data?.current as DropData | undefined)?.type;
  // 分割ゾーンはリスト/行に重なるため最優先
  const split = pool.filter((c) => typeOf(c) === "split");
  if (split.length) return split;
  const specific = pool.filter((c) => {
    const t = typeOf(c);
    return t === "dir" || t === "tab" || t === "fav" || t === "group";
  });
  return specific.length ? specific : pool;
};

export function DndProvider({ children }: { children: ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const drag = useUiStore((s) => s.drag);
  const dropMode = useUiStore((s) => s.dropMode);
  const overType = useUiStore((s) => s.dragOverType);
  const promotedRef = useRef(false);

  // ドラッグ中のみ Ctrl キーを監視して移動/コピーを切り替える。
  // ファイルドラッグでポインタがウィンドウ外へ出たらOSドラッグへ昇格
  // (Teams・VSCode・エクスプローラー等へそのままドロップできる)
  useEffect(() => {
    if (!drag) return;
    const update = (e: PointerEvent | KeyboardEvent) => {
      // 既定はコピー、Ctrl押下中のみ移動
      useUiStore.getState().setDropMode(e.ctrlKey ? "move" : "copy");
      if (
        e instanceof PointerEvent &&
        drag.kind === "file" &&
        !promotedRef.current &&
        (e.clientX < 0 ||
          e.clientY < 0 ||
          e.clientX > window.innerWidth ||
          e.clientY > window.innerHeight)
      ) {
        promotedRef.current = true;
        const paths = drag.paths;
        const ui = useUiStore.getState();
        ui.setDrag(null);
        ui.setDragOverType(null);
        void (async () => {
          try {
            // シェルネイティブの DoDragDrop (Explorer/Teams/ブラウザ等へドロップ可能)
            await startOsDrag(paths);
          } catch {
            // OSドラッグ不可でも内部状態は既にクリア済み
          }
          // dnd-kit側の掴みっぱなし状態をEscapeで解除
          window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        })();
      }
    };
    window.addEventListener("pointermove", update);
    window.addEventListener("keydown", update);
    window.addEventListener("keyup", update);
    return () => {
      window.removeEventListener("pointermove", update);
      window.removeEventListener("keydown", update);
      window.removeEventListener("keyup", update);
    };
  }, [drag]);

  const onDragStart = (e: DragStartEvent) => {
    const data = e.active.data.current as DragData | undefined;
    if (!data) return;
    const ui = useUiStore.getState();
    if (data.kind === "tab") {
      ui.setDrag({
        kind: "tab",
        paths: [],
        tabId: data.tabId,
        tabPaneId: data.paneId,
        label: data.label,
      });
    } else if (data.kind === "favGroup") {
      ui.setDrag({ kind: "favGroup", paths: [], groupName: data.group });
    } else if (data.kind === "favorite") {
      ui.setDrag({
        kind: "favorite",
        paths: [data.path],
        favoriteIsDir: data.isDir,
        favoriteReorderable: data.fromFavorites,
      });
    } else {
      let paths: string[];
      if (data.paths) {
        // 検索結果など: 選択済みパスが直接渡ってくる
        paths = data.paths;
      } else {
        const dir = useDirectoryStore.getState();
        const view = data.tabId ? dir.views[data.tabId] : undefined;
        if (view?.selection.has(data.path)) {
          paths = [...view.selection];
        } else {
          paths = [data.path];
          if (view && data.tabId) dir.setSelection(data.tabId, new Set([data.path]));
        }
      }
      ui.setDrag({ kind: "file", paths, sourceTabId: data.tabId, dirPaths: data.dirPaths });
      promotedRef.current = false;
    }
    ui.setDropMode("copy");
  };

  const onDragMove = (e: DragMoveEvent) => {
    const ui = useUiStore.getState();
    const over = e.over?.data.current as DropData | undefined;
    let after = false;
    if (ui.drag?.kind === "favorite" && ui.drag.favoriteReorderable) {
      after = over?.type === "fav" && !!over.favPath && pointerInLowerHalf(e);
    } else if (ui.drag?.kind === "favGroup") {
      after =
        ((over?.type === "group" && !!over.group) ||
          (over?.type === "fav" && !!over.favPath)) &&
        pointerInLowerHalf(e);
    } else {
      return;
    }
    if (after !== ui.dragOverAfter) ui.setDragOverAfter(after);
  };

  const onDragOver = (e: DragOverEvent) => {
    const over = e.over?.data.current as DropData | undefined;
    // 分割ゾーンはバッジに方向を出すため "split-row" / "split-column" として区別する
    const type =
      over?.type === "split" ? `split-${over.splitDirection ?? "row"}` : (over?.type ?? null);
    useUiStore.getState().setDragOverType(type);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const ui = useUiStore.getState();
    const current = ui.drag;
    ui.setDrag(null);
    ui.setDragOverType(null);
    ui.setDragOverAfter(false);
    const over = e.over?.data.current as DropData | undefined;
    if (!current || !over) return;
    const tabs = useTabsStore.getState();

    // タブのドラッグ = 並び替え / ペイン間移動 / リストへ落とすとフォルダコピー
    if (current.kind === "tab") {
      if (!current.tabId || !current.tabPaneId) return;
      const fromPane = current.tabPaneId as PaneId;
      // ファイルリストやフォルダ行への「タブのフォルダをコピー」(確認付き)
      if ((over.type === "list" || over.type === "dir" || over.type === "fav") && over.dir) {
        const tab = tabs.panes[fromPane].tabs.find((t) => t.id === current.tabId);
        if (!tab) return;
        const src = tab.path.replace(/[\\/]+$/, "");
        if (/^[A-Za-z]:$/.test(src)) return; // ドライブ全体のコピーは不可
        const destDir = over.dir;
        if (destDir === src || destDir.startsWith(src + "\\")) return; // 自分の中へは不可
        void (async () => {
          if (useSettingsStore.getState().confirmDrop) {
            const ok = await appConfirm(
              ja.dnd.confirmTabCopy(src.split("\\").pop() ?? src, destDir),
              { title: ja.dnd.copyTitle },
            );
            if (!ok) return;
          }
          await transferItems([src], destDir, "copy");
        })().catch((err) => {
          useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(err)));
        });
        return;
      }
      if (over.type === "split") {
        // ドロップしたゾーンの向きでデュアルペインの並び方向を決める
        useSettingsStore
          .getState()
          .update({ paneDirection: over.splitDirection === "column" ? "column" : "row" });
        tabs.splitTabToRight(current.tabId);
      } else if (over.type === "tab" && over.paneId && over.tabId) {
        if (over.tabId === current.tabId) return;
        const toIndex = tabs.panes[over.paneId].tabs.findIndex((t) => t.id === over.tabId);
        tabs.moveTab(fromPane, current.tabId, over.paneId, toIndex);
      } else if (over.type === "tabbar" && over.paneId) {
        tabs.moveTab(fromPane, current.tabId, over.paneId, tabs.panes[over.paneId].tabs.length);
      }
      return;
    }

    // グループヘッダーのドラッグ = グループの並び替え
    // (お気に入り項目の位置へも挿入でき、お気に入りと混在した順に並べられる)
    if (current.kind === "favGroup") {
      if (!current.groupName) return;
      const fav = useFavoritesStore.getState();
      if (over.type === "group") {
        if (over.group) {
          fav.placeChild(
            { kind: "group", id: current.groupName },
            { kind: "group", id: over.group },
            pointerInLowerHalf(e),
          );
        } else {
          fav.placeChild({ kind: "group", id: current.groupName }, { kind: "top" }, false);
        }
      } else if (over.type === "fav" && over.favPath) {
        fav.placeChild(
          { kind: "group", id: current.groupName },
          { kind: "fav", id: over.favPath },
          pointerInLowerHalf(e),
        );
      }
      return;
    }

    // お気に入りのドラッグ = そのフォルダをドロップ先ペイン/タブに表示
    if (current.kind === "favorite") {
      const path = current.paths[0];
      // グループヘッダーへのドロップ = グループ移動
      if (over.type === "group") {
        useFavoritesStore.getState().setGroup(path, over.group ?? null);
        return;
      }
      // 別のお気に入り項目へのドロップ = 並び替え(上半分=前へ / 下半分=後ろへ挿入)
      if (over.type === "fav" && over.favPath && current.favoriteReorderable) {
        useFavoritesStore
          .getState()
          .placeChild(
            { kind: "fav", id: path },
            { kind: "fav", id: over.favPath },
            pointerInLowerHalf(e),
          );
        return;
      }
      if (current.favoriteIsDir === false) {
        // ファイルのお気に入りはどこに落としても直接開く
        void openFileDefault(path);
        return;
      }
      if (over.type === "list" && over.paneId) {
        tabs.navigate(over.paneId, path);
      } else if (over.type === "tab" && over.paneId && over.tabId) {
        tabs.activateTab(over.paneId, over.tabId);
        tabs.navigate(over.paneId, path);
      } else if (over.type === "tabbar" && over.paneId) {
        tabs.openTab(over.paneId, path);
      }
      return;
    }

    // ファイル/フォルダをチャットへ = 添付に追加
    if (over.type === "chat") {
      if (over.chatId && current.kind === "file") {
        useChatStore.getState().addAttachments(over.chatId, current.paths);
      }
      return;
    }

    // ファイル/フォルダを「お気に入り」タイトルやグループヘッダーへ = ピン留め
    if (over.type === "group") {
      const fav = useFavoritesStore.getState();
      const view = useDirectoryStore.getState().views[current.sourceTabId ?? ""];
      for (const p of current.paths) {
        const isDir = current.dirPaths
          ? current.dirPaths.includes(p)
          : (view?.entries.find((en) => en.path === p)?.isDir ?? true);
        fav.pin(p, isDir);
        fav.setGroup(p, over.group ?? null);
      }
      return;
    }

    // フォルダをタブバー(空き部分)へ = 新しいタブで開く
    if (over.type === "tabbar") {
      if (!over.paneId) return;
      let dirs: string[];
      if (current.dirPaths) {
        dirs = current.paths.filter((p) => current.dirPaths!.includes(p));
      } else {
        if (!current.sourceTabId) return;
        const view = useDirectoryStore.getState().views[current.sourceTabId];
        dirs = current.paths.filter(
          (p) => view?.entries.find((en) => en.path === p)?.isDir,
        );
      }
      for (const d of dirs) tabs.openTab(over.paneId, d);
      return;
    }

    // 通常のファイル転送
    const destDir = over.dir;
    if (!destDir) return;
    // 自分自身(またはその配下)へのドロップは禁止
    if (current.paths.some((p) => destDir === p || destDir.startsWith(p + "\\"))) return;
    const mode = ui.dropMode;
    // 同じフォルダへの移動は no-op (コピーは「- コピー」名での複製として通す)
    if (mode === "move" && current.paths.every((p) => parentDir(p) === destDir)) return;
    const paths = current.paths;
    void (async () => {
      if (useSettingsStore.getState().confirmDrop) {
        const ok = await appConfirm(ja.dnd.confirmTransfer(paths.length, destDir, mode), {
          title: mode === "move" ? ja.dnd.moveTitle : ja.dnd.copyTitle,
        });
        if (!ok) return;
      }
      await transferItems(paths, destDir, mode);
    })().catch((err) => {
      useFileOpsStore.getState().finishOp("", ja.fileOp.error(String(err)));
    });
  };

  const badge = () => {
    if (!drag) return null;
    if (drag.kind === "tab") {
      const copyTarget = overType === "list" || overType === "dir" || overType === "fav";
      return (
        <>
          {copyTarget ? <Copy size={13} /> : <ExternalLink size={13} />}
          {drag.label}
          {copyTarget
            ? ` を${ja.dnd.copyHere}`
            : overType === "split-column"
              ? ` を${ja.dnd.splitDown}`
              : overType === "split-row"
                ? ` を${ja.dnd.splitRight}`
                : ""}
        </>
      );
    }
    if (drag.kind === "favGroup") {
      return (
        <>
          <ArrowUpDown size={13} />
          {ja.dnd.reorder}
        </>
      );
    }
    if (drag.kind === "favorite") {
      if (overType === "fav" && drag.favoriteReorderable) {
        return (
          <>
            <ArrowUpDown size={13} />
            {ja.dnd.reorder}
          </>
        );
      }
      return (
        <>
          <FolderOpen size={13} />
          {overType === "group" ? ja.dnd.toGroup : ja.dnd.show}
        </>
      );
    }
    if (overType === "chat") {
      return (
        <>
          <Paperclip size={13} />
          {ja.dnd.attachChat}
        </>
      );
    }
    if (overType === "group") {
      return (
        <>
          <Pin size={13} />
          {ja.dnd.addFavorite}
        </>
      );
    }
    if (overType === "tabbar") {
      return (
        <>
          <ExternalLink size={13} />
          {ja.dnd.openAsTab}
        </>
      );
    }
    return (
      <>
        {dropMode === "copy" ? <Copy size={13} /> : <MoveRight size={13} />}
        {drag.paths.length} {ja.dnd.items}
      </>
    );
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      onDragStart={onDragStart}
      onDragMove={onDragMove}
      onDragOver={onDragOver}
      onDragEnd={onDragEnd}
      onDragCancel={() => {
        useUiStore.getState().setDrag(null);
        useUiStore.getState().setDragOverType(null);
        useUiStore.getState().setDragOverAfter(false);
      }}
    >
      {children}
      <DragOverlay dropAnimation={null} modifiers={[followCursor]}>
        {drag && <div className="drag-badge">{badge()}</div>}
      </DragOverlay>
    </DndContext>
  );
}
