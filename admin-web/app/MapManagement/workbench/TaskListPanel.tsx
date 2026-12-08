import { Icon } from "../../../common/Icon";
import type { HomeWorkbenchModel } from "../core/MapWorkbenchModel";
import type { DrawingTask } from "../dispatch/TaskSelection";
import { isPendingDispatchTask } from "../dispatch/TaskStatus";

const TASK_DOT_COLORS = [
  "rgba(26, 102, 255, 0.8)",
  "rgba(255, 77, 77, 0.8)",
  "rgba(32, 178, 107, 0.8)",
  "rgba(244, 122, 35, 0.8)",
  "rgba(153, 51, 255, 0.8)",
  "rgba(0, 180, 180, 0.8)",
];

type TaskListPanelProps = {
  isCollapsed: boolean;
  model: HomeWorkbenchModel;
  onToggle: () => void;
  tasks: DrawingTask[];
  onDispatchTask: (taskId: string) => void;
  onLocateTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
  mapCardId?: string;
};

export function TaskListPanel({
  isCollapsed,
  model,
  onToggle,
  tasks,
  onDispatchTask,
  onLocateTask,
  onDeleteTask,
  mapCardId,
}: TaskListPanelProps) {
  // 仅按区县过滤
  const districtTasks = mapCardId
    ? tasks.filter((t) => {
        if (!t.filterConditions?.districts || t.filterConditions.districts.length === 0) return true;
        return t.filterConditions.districts.includes(mapCardId);
      })
    : tasks;
  const hasTasks = districtTasks.length > 0;
  const pendingTasks = districtTasks.filter(isPendingDispatchTask);
  const hasPendingTasks = pendingTasks.length > 0;

  return (
    <aside className="map-list-panel">
      <div className="map-list-panel__header">
        <h1>{model.leftPanel.title}</h1>
        <div className="map-list-panel__icons">
          <Icon name="order" />
          <Icon name="search" />
        </div>
      </div>
      <div className="map-list-panel__body" hidden={isCollapsed} id="map-list-panel-body">
        {hasPendingTasks ? (
          <div className="map-list-panel__task-list">
            {pendingTasks.map((task) => (
              <TaskListItem
                key={task.id}
                task={task}
                onDeleteTask={onDeleteTask}
                onDispatchTask={onDispatchTask}
                onLocateTask={onLocateTask}
              />
            ))}
          </div>
        ) : (
          <TaskListEmptyState hasTasks={hasTasks} emptyTitle={model.leftPanel.emptyTitle} />
        )}
      </div>
      <button
        aria-controls="map-list-panel-body"
        aria-expanded={!isCollapsed}
        className="map-list-panel__collapse"
        onClick={onToggle}
        type="button"
      >
        {isCollapsed ? "展开" : "收起"}
        <span />
      </button>
    </aside>
  );
}

function TaskListItem({
  task,
  onDispatchTask,
  onLocateTask,
  onDeleteTask,
}: {
  task: DrawingTask;
  onDispatchTask: (taskId: string) => void;
  onLocateTask: (taskId: string) => void;
  onDeleteTask: (taskId: string) => void;
}) {
  const dotColor = TASK_DOT_COLORS[task.colorIndex % TASK_DOT_COLORS.length];

  return (
    <div className="map-list-panel__task-item">
      <div className="map-list-panel__task-main">
        <span
          className="map-list-panel__task-dot"
          style={{ background: dotColor }}
        />
        <div className="map-list-panel__task-info">
          <div className="map-list-panel__task-name">{task.name}</div>
          <div className="map-list-panel__task-meta">
            <span>包含 {task.pointCount} 个点位</span>
          </div>
        </div>
        <div className="map-list-panel__task-actions">
          <button
            type="button"
            className="map-list-panel__task-icon-btn"
            title="定位到此区域"
            onClick={() => onLocateTask(task.id)}
          >
            <Icon name="pin" size={14} />
          </button>
          <button
            type="button"
            className="map-list-panel__task-dispatch-btn"
            title="派发任务"
            onClick={() => onDispatchTask(task.id)}
          >
            派发
          </button>
          <button
            type="button"
            className="map-list-panel__task-icon-btn is-danger"
            title="删除任务"
            onClick={() => onDeleteTask(task.id)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

function TaskListEmptyState({ hasTasks, emptyTitle }: { hasTasks: boolean; emptyTitle: string }) {
  return (
    <div className={`map-list-panel__empty${hasTasks ? " is-compact" : ""}`}>
      <div className="map-list-panel__empty-art">
        <span />
        <span />
        <span />
      </div>
      {hasTasks ? (
        <>
          <strong>暂无待派发任务</strong>
          <p>已派发任务可在左下角任务状态查看</p>
        </>
      ) : (
        <>
          <strong>{emptyTitle}</strong>
          <p>请先使用任务工具圈选区域</p>
        </>
      )}
    </div>
  );
}
