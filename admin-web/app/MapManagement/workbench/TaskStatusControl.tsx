import { useEffect, useState } from "react";
import { Icon } from "../../../common/Icon";
import type { DrawingTask } from "../dispatch/TaskSelection";
import {
  isCompletedTask,
  isInTransitTask,
  type TaskPointProgress,
} from "../dispatch/TaskStatus";
import { TaskDispatchDetailDrawer } from "./TaskDispatchDetailDrawer";
import { TaskOverviewModal } from "./TaskOverviewModal";
import type { WifiMarkerRow } from "../wifi/WifiMarkers";

type TaskStatusControlProps = {
  isOpen: boolean;
  tasks: DrawingTask[];
  onClose: () => void;
  onLocateTask: (taskId: string) => void;
  getTaskPointProgress: (task: DrawingTask) => TaskPointProgress;
  onToggle: () => void;
  onDeleteTask?: (taskId: string) => void;
  canDeleteTask?: (task: DrawingTask) => boolean;
  onTaskDetailOpen?: (taskId: string) => void;
  onLocatePoint?: (lat: number, lng: number) => void;
  wifiRows?: WifiMarkerRow[];
};

export function TaskStatusControl({
  isOpen,
  tasks,
  onClose,
  onLocateTask,
  getTaskPointProgress,
  onToggle,
  onDeleteTask,
  canDeleteTask,
  onTaskDetailOpen,
  onLocatePoint,
  wifiRows,
}: TaskStatusControlProps) {
  const [activeTab, setActiveTab] = useState<"inTransit" | "completed">("inTransit");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [isAllTasksOpen, setIsAllTasksOpen] = useState(false);
  const [isPanelExpanded, setIsPanelExpanded] = useState(false);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;
  const inTransitTasks = tasks.filter(isInTransitTask);
  const completedTasks = tasks.filter(isCompletedTask);
  const activeTasks = activeTab === "inTransit" ? inTransitTasks : completedTasks;
  const totalPages = Math.max(1, Math.ceil(activeTasks.length / PAGE_SIZE));
  const pagedTasks = activeTasks.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const totalStatusTasks = inTransitTasks.length + completedTasks.length;
  const selectedTask = selectedTaskId
    ? tasks.find((task) => task.id === selectedTaskId) ?? null
    : null;

  useEffect(() => {
    if (!isOpen) {
      setSelectedTaskId(null);
      setIsAllTasksOpen(false);
      setIsPanelExpanded(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!selectedTaskId) return;
    if (!activeTasks.some((task) => task.id === selectedTaskId)) {
      setSelectedTaskId(null);
    }
  }, [activeTasks, selectedTaskId]);

  function handleSelectTask(taskId: string) {
    setSelectedTaskId(taskId);
    onTaskDetailOpen?.(taskId);
  }

  return (
    <>
      <button
        type="button"
        className={`map-task-status-launcher${isOpen ? " is-active" : ""}`}
        onClick={onToggle}
        aria-label="任务状态"
      >
        <Icon name="order" size={20} />
        {totalStatusTasks > 0 && <strong>{totalStatusTasks}</strong>}
      </button>

      {isOpen && (
        <section
          className={`map-task-status-panel${isPanelExpanded ? " is-expanded" : ""}`}
          aria-label="任务状态"
        >
          <button
            type="button"
            className="map-task-status-panel__resize-toggle"
            title={isPanelExpanded ? "折叠任务状态面板" : "展开任务状态面板"}
            aria-label={isPanelExpanded ? "折叠任务状态面板" : "展开任务状态面板"}
            aria-expanded={isPanelExpanded}
            onClick={() => setIsPanelExpanded((current) => !current)}
          >
            <span className="map-task-status-panel__resize-icon" aria-hidden="true" />
          </button>
          <header className="map-task-status-panel__header">
            <div>
              <div className="map-task-status-panel__title-row">
                <h2>任务状态</h2>
                <button
                  className="map-task-status-panel__view-all"
                  onClick={() => setIsAllTasksOpen(true)}
                  type="button"
                >
                  查看全部
                </button>
              </div>
              <p>查看已派发任务和完结任务</p>
            </div>
            <button className="map-task-status-panel__close" type="button" aria-label="关闭任务状态" onClick={onClose}>
              <Icon name="x" size={14} />
            </button>
          </header>

          <div className="map-task-status-panel__tabs" role="tablist">
            <button
              type="button"
              className={activeTab === "inTransit" ? "is-active" : ""}
              onClick={() => { setActiveTab("inTransit"); setPage(1); }}
              role="tab"
              aria-selected={activeTab === "inTransit"}
            >
              在途 <span>{inTransitTasks.length}</span>
            </button>
            <button
              type="button"
              className={activeTab === "completed" ? "is-active" : ""}
              onClick={() => { setActiveTab("completed"); setPage(1); }}
              role="tab"
              aria-selected={activeTab === "completed"}
            >
              已完结 <span>{completedTasks.length}</span>
            </button>
          </div>

          <div className="map-task-status-panel__body">
            {activeTasks.length === 0 ? (
              <div className="map-task-status-panel__empty">
                {activeTab === "inTransit" ? "暂无在途任务" : "暂无已完结任务"}
              </div>
            ) : (
              <>
                {pagedTasks.map((task) => {
                  const pointProgress = getTaskPointProgress(task);
                  const isDeleteDisabled = isCompletedTask(task) || pointProgress.completed > 0;
                  return (
                    <div
                      key={task.id}
                      role="button"
                      tabIndex={0}
                      className={`map-task-status-panel__item${
                        selectedTaskId === task.id ? " is-selected" : ""
                      }`}
                      onClick={() => handleSelectTask(task.id)}
                      onKeyDown={(event) => {
                        if (event.key !== "Enter" && event.key !== " ") return;
                        event.preventDefault();
                        handleSelectTask(task.id);
                      }}
                    >
                      <span className="map-task-status-panel__item-main">
                        <strong>{task.name}</strong>
                        <span>{task.pointCount} 个点位</span>
                      </span>
                      <span className="map-task-status-panel__assignee">
                        <span>派发对象</span>
                        <strong>{task.dispatchedTo || "未记录"}</strong>
                      </span>
                      <span className="map-task-status-panel__item-actions">
                        {onDeleteTask && task.dispatchedTo && (!canDeleteTask || canDeleteTask(task)) && (
                          <button
                            type="button"
                            className="map-task-status-panel__item-cancel"
                            title={isDeleteDisabled ? "已有完成点位，无法删除任务" : "删除任务，恢复点位为待处理"}
                            disabled={isDeleteDisabled}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isDeleteDisabled) return;
                              onDeleteTask(task.id);
                            }}
                            aria-label={`删除任务 ${task.name}`}
                          >
                            <Icon name="x" size={12} />
                          </button>
                        )}
                        <Icon name="chevron" size={13} />
                      </span>
                    </div>
                  );
                })}
                {totalPages > 1 && (
                  <div className="map-task-status-panel__pager">
                    <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>‹</button>
                    <span>{page}/{totalPages}</span>
                    <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>›</button>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      )}

      {selectedTask && (
        <TaskDispatchDetailDrawer
          task={selectedTask}
          onClose={() => setSelectedTaskId(null)}
          pointProgress={getTaskPointProgress(selectedTask)}
          onLocateTask={onLocateTask}
          onLocatePoint={onLocatePoint}
          wifiRows={wifiRows}
        />
      )}

      <TaskOverviewModal
        getTaskPointProgress={getTaskPointProgress}
        onClose={() => setIsAllTasksOpen(false)}
        onLocatePoint={onLocatePoint}
        onLocateTask={onLocateTask}
        open={isAllTasksOpen}
        tasks={tasks}
        wifiRows={wifiRows}
      />
    </>
  );
}
