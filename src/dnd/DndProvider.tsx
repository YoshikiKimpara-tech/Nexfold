import {
  DndContext,
  DragOverlay,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { Copy, MoveRight } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { transferItems } from "../actions/fileActions";
import { useDirectoryStore } from "../stores/directoryStore";
import { useUiStore } from "../stores/uiStore";

export interface DragData {
  path: string;
  tabId: string;
}

export interface DropData {
  dir: string;
}

function parentDir(p: string): string {
  return p.slice(0, p.lastIndexOf("\\")) || p;
}

export function DndProvider({ children }: { children: ReactNode }) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
  );
  const dragPaths = useUiStore((s) => s.dragPaths);
  const dropMode = useUiStore((s) => s.dropMode);

  // ドラッグ中のみ Ctrl キーを監視して移動/コピーを切り替える
  useEffect(() => {
    if (!dragPaths) return;
    const update = (e: PointerEvent | KeyboardEvent) =>
      useUiStore.getState().setDropMode(e.ctrlKey ? "copy" : "move");
    window.addEventListener("pointermove", update);
    window.addEventListener("keydown", update);
    window.addEventListener("keyup", update);
    return () => {
      window.removeEventListener("pointermove", update);
      window.removeEventListener("keydown", update);
      window.removeEventListener("keyup", update);
    };
  }, [dragPaths]);

  const onDragStart = (e: DragStartEvent) => {
    const data = e.active.data.current as DragData | undefined;
    if (!data) return;
    const dir = useDirectoryStore.getState();
    const view = dir.views[data.tabId];
    let paths: string[];
    if (view?.selection.has(data.path)) {
      paths = [...view.selection];
    } else {
      paths = [data.path];
      if (view) dir.setSelection(data.tabId, new Set([data.path]));
    }
    useUiStore.getState().setDragPaths(paths);
    useUiStore.getState().setDropMode("move");
  };

  const onDragEnd = (e: DragEndEvent) => {
    const ui = useUiStore.getState();
    const paths = ui.dragPaths;
    ui.setDragPaths(null);
    const drop = e.over?.data.current as DropData | undefined;
    if (!paths || !drop) return;
    const destDir = drop.dir;
    // 自分自身(またはその配下)へのドロップは禁止
    if (paths.some((p) => destDir === p || destDir.startsWith(p + "\\"))) return;
    const mode = ui.dropMode;
    // 同じフォルダへの移動は no-op
    if (mode === "move" && paths.every((p) => parentDir(p) === destDir)) return;
    void transferItems(paths, destDir, mode);
  };

  return (
    <DndContext
      sensors={sensors}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => useUiStore.getState().setDragPaths(null)}
    >
      {children}
      <DragOverlay dropAnimation={null}>
        {dragPaths && (
          <div className="drag-badge">
            {dropMode === "copy" ? <Copy size={13} /> : <MoveRight size={13} />}
            {dragPaths.length} 項目
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}
