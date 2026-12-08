import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../common/Icon";
import { DataAdminPagination } from "../../common/DataAdminPagination";
import {
  fetchDepartmentHierarchy,
  fetchUsersPage,
  createDept,
  deleteDepts,
} from "../Api/UserApi";
import {
  buildFullDeptTree,
  getLevelLabel,
  toMemberDisplay,
  filterMembersByStatus,
  filterMembersByKeyword,
  filterTreeNode,
  collectMatchingAncestors,
  findDeptIdByPath,
  findDeptNodeByPath,
  collectSubtreeDeptIds,
  canDeleteDepartments,
  GENDER_LABELS,
  STATUS_LABELS,
  type FlatTreeNode,
  type MemberDisplay,
} from "./DepartmentManagement.logic";
import "./styles.css";

type DepartmentManagementProps = {
  currentUserIdentity?: string | null;
};

export function DepartmentManagement({ currentUserIdentity }: DepartmentManagementProps) {
  // ---- 部门树状态 ----
  const [treeRoots, setTreeRoots] = useState<FlatTreeNode[]>([]);
  const [treeLoading, setTreeLoading] = useState(true);
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeKeyword, setTreeKeyword] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [selectedPath, setSelectedPath] = useState("");

  // ---- 新增部门弹窗 ----
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [addParentPath, setAddParentPath] = useState("");
  const [addParentName, setAddParentName] = useState("");
  const [addDeptName, setAddDeptName] = useState("");
  const [addOrderNum, setAddOrderNum] = useState(1);
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);

  // ---- 成员列表状态 ----
  const [members, setMembers] = useState<MemberDisplay[]>([]);
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [membersTotal, setMembersTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState("");
  const [memberKeyword, setMemberKeyword] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize] = useState(10);
  const canDelete = useMemo(
    () => canDeleteDepartments(currentUserIdentity),
    [currentUserIdentity],
  );

  // ---- 加载部门树 ----
  const loadTree = useCallback(async () => {
    setTreeLoading(true);
    setTreeError(null);
    try {
      // deptTree 节点自带 dept_id（normalizeSysDeptTree 已保留），直接构建展示树。
      // WHY: 之前用 fetchDeptList(/api/sys/system/dept/list) 拼 path→id 映射，
      // 但该接口返回无 children 的扁平列表，path 匹配只对顶级根有效，
      // 深层部门 deptId 全部为 0，导致新增时 parent_id 被传成 0 建到顶级。
      const rawTree = await fetchDepartmentHierarchy();
      const flat = buildFullDeptTree(rawTree);

      setTreeRoots(flat);
      const firstLevelIds = new Set(flat.map((n) => n.path));
      setExpandedIds(firstLevelIds);
    } catch (err) {
      setTreeError(err instanceof Error ? err.message : "获取部门层级失败");
    } finally {
      setTreeLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadTree();
    return () => { cancelled = true; };
  }, [loadTree]);

  // ---- 选中部门 → 加载成员 ----
  useEffect(() => {
    if (!selectedPath) {
      setMembers([]);
      setMembersTotal(0);
      return;
    }
    let cancelled = false;
    setMembersLoading(true);
    setMembersError(null);
    setCurrentPage(1);
    void (async () => {
      try {
        const result = await fetchUsersPage(1, 30, { city: selectedPath });
        if (cancelled) return;
        setMembers(result.users.map(toMemberDisplay));
        setMembersTotal(result.total);
      } catch (err) {
        if (!cancelled) setMembersError(err instanceof Error ? err.message : "获取成员列表失败");
      } finally {
        if (!cancelled) setMembersLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [selectedPath]);

  // ---- 分页切换 ----
  useEffect(() => {
    if (!selectedPath || currentPage === 1) return;
    let cancelled = false;
    setMembersLoading(true);
    setMembersError(null);
    void (async () => {
      try {
        const result = await fetchUsersPage(currentPage, 30, { city: selectedPath });
        if (cancelled) return;
        setMembers(result.users.map(toMemberDisplay));
        setMembersTotal(result.total);
      } catch (err) {
        if (!cancelled) setMembersError(err instanceof Error ? err.message : "获取成员列表失败");
      } finally {
        if (!cancelled) setMembersLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [currentPage, selectedPath]);

  // ---- 筛选 ----
  const displayMembers = useMemo(() => {
    let result = filterMembersByStatus(members, statusFilter);
    result = filterMembersByKeyword(result, memberKeyword);
    return result;
  }, [members, statusFilter, memberKeyword]);

  const pageCount = Math.max(1, Math.ceil(membersTotal / pageSize));

  // ---- 树操作 ----
  const toggleExpand = useCallback((path: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);

  const selectDept = useCallback((path: string) => {
    setSelectedPath(path);
    setStatusFilter("");
    setMemberKeyword("");
  }, []);

  // ---- 新增部门 ----
  const handleOpenAdd = useCallback((parentPath: string, parentName: string) => {
    setAddParentPath(parentPath);
    setAddParentName(parentName);
    setAddDeptName("");
    setAddOrderNum(1);
    setAddError(null);
    setIsAddModalOpen(true);
  }, []);

  const handleSubmitAdd = useCallback(async () => {
    if (!addDeptName.trim()) {
      setAddError("部门名称不能为空");
      return;
    }
    if (addDeptName.trim().length < 2 || addDeptName.trim().length > 30) {
      setAddError("部门名称长度 2-30 个字符");
      return;
    }

    setAddBusy(true);
    setAddError(null);
    try {
      // 通过路径找到父部门的 dept_id
      const parentId = findDeptIdByPath(treeRoots, addParentPath);
      await createDept({
        parent_id: parentId ?? 0,
        dept_name: addDeptName.trim(),
        order_num: addOrderNum,
        status: "0",
      });
      setIsAddModalOpen(false);
      // 刷新树并展开父节点
      await loadTree();
      setExpandedIds((prev) => {
        const next = new Set(prev);
        next.add(addParentPath);
        return next;
      });
    } catch (err) {
      setAddError(err instanceof Error ? err.message : "新增部门失败");
    } finally {
      setAddBusy(false);
    }
  }, [addDeptName, addOrderNum, addParentPath, treeRoots, loadTree]);

  // ---- 删除部门 ----
  const handleDelete = useCallback(async (nodePath: string, nodeName: string) => {
    if (!canDelete) {
      alert("仅超级管理员可以删除部门");
      return;
    }
    const node = findDeptNodeByPath(treeRoots, nodePath);
    if (!node) {
      alert("未找到部门，无法删除");
      return;
    }

    const deptIds = collectSubtreeDeptIds(node);
    if (deptIds.length === 0) {
      alert("未找到部门ID，无法删除");
      return;
    }

    const targetDescription = deptIds.length > 1
      ? `“${nodeName}”及其下属的 ${deptIds.length - 1} 个部门`
      : `“${nodeName}”`;
    if (!window.confirm(`确定要删除${targetDescription}吗？此操作无法撤销。`)) return;

    setDeletingPath(nodePath);
    try {
      // 必须由叶子到父级依次删除，才能兼容后端“存在子部门时禁止删除父级”的校验。
      for (const deptId of deptIds) {
        await deleteDepts(String(deptId));
      }
      await loadTree();
      if (selectedPath === nodePath || selectedPath.startsWith(nodePath + "/")) {
        setSelectedPath("");
      }
    } catch (err) {
      // 级联删除可能在中途因后端约束失败；重新拉树，避免继续展示已删的下属节点。
      await loadTree();
      alert(err instanceof Error ? err.message : "删除部门失败");
    } finally {
      setDeletingPath(null);
    }
  }, [canDelete, treeRoots, loadTree, selectedPath]);

  // ---- 搜索 ----
  const filteredTree = useMemo(() => {
    if (!treeKeyword.trim()) return treeRoots;
    const kw = treeKeyword.trim().toLowerCase();
    return treeRoots.map((n) => filterTreeNode(n, kw)).filter((n): n is FlatTreeNode => n !== null);
  }, [treeRoots, treeKeyword]);

  useEffect(() => {
    if (!treeKeyword.trim() || !treeRoots.length) return;
    const idsToExpand = new Set(expandedIds);
    const kw = treeKeyword.trim().toLowerCase();
    for (const root of treeRoots) collectMatchingAncestors(root, kw, idsToExpand);
    setExpandedIds(idsToExpand);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeKeyword]);

  const selectedName = useMemo(() => {
    if (!selectedPath) return null;
    return selectedPath.split("/").pop() ?? null;
  }, [selectedPath]);

  // ---- 渲染 ----
  return (
    <div className="department-management">
      <div className="dept-page-header">
        <div>
          <h2 className="dept-page-header__title">部门管理</h2>
          <p className="dept-page-header__desc">查看公司组织架构及成员信息</p>
        </div>
      </div>

      <div className="dept-content">
        {/* 左栏：部门树 */}
        <div className="dept-tree-panel">
          <div className="dept-tree-panel__header">
            <Icon name="org" size={18} />
            <span className="dept-tree-panel__title">组织架构</span>
          </div>
          <div className="dept-tree-panel__body">
            <div className="dept-tree-panel__search">
              <Icon name="search" size={16} />
              <input type="text" placeholder="搜索部门名称" value={treeKeyword} onChange={(e) => setTreeKeyword(e.target.value)} />
            </div>
            <div className="dept-tree-panel__tree">
              {treeLoading && <div className="dept-tree-panel__loading">加载中…</div>}
              {treeError && <div className="dept-tree-panel__error">{treeError}</div>}
              {!treeLoading && !treeError && filteredTree.length === 0 && (
                <div className="dept-tree-panel__empty">暂无部门数据</div>
              )}
              {!treeLoading && !treeError && filteredTree.length > 0 && (
                <TreeNodeList
                  nodes={filteredTree}
                  depth={0}
                  expandedIds={expandedIds}
                  selectedPath={selectedPath}
                  onToggle={toggleExpand}
                  onSelect={selectDept}
                  onAdd={handleOpenAdd}
                  onDelete={handleDelete}
                  deletingPath={deletingPath}
                  canDelete={canDelete}
                />
              )}
            </div>
          </div>
        </div>

        {/* 右栏：成员列表 */}
        <div className="dept-member-panel">
          <div className="dept-member-panel__header">
            <h3 className="dept-member-panel__title">{selectedName ? `${selectedName} — 成员` : "成员列表"}</h3>
            <span className="dept-member-panel__count">
              {selectedPath ? (membersLoading ? "加载中…" : `${membersTotal} 人`) : "请选择左侧部门"}
            </span>
          </div>

          {selectedPath && (
            <>
              <div className="dept-member-panel__filters">
                <div className="dept-member-panel__search">
                  <Icon name="search" size={16} />
                  <input type="text" placeholder="搜索姓名 / 手机 / 邮箱" value={memberKeyword} onChange={(e) => setMemberKeyword(e.target.value)} />
                </div>
                <select className="dept-member-panel__status-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                  <option value="">全部状态</option>
                  <option value="0">正常</option>
                  <option value="1">停用</option>
                </select>
              </div>

              <div className="dept-member-panel__table-wrapper">
                {membersError && <div className="dept-member-panel__error">{membersError}</div>}
                {!membersError && (
                  <table className="dept-member-table">
                    <thead>
                      <tr><th>姓名</th><th>性别</th><th>职位</th><th>手机号码</th><th>邮箱</th><th>部门</th><th>状态</th><th>创建时间</th></tr>
                    </thead>
                    <tbody>
                      {membersLoading && <tr><td colSpan={8} className="dept-member-table__loading">加载中…</td></tr>}
                      {!membersLoading && displayMembers.length === 0 && <tr><td colSpan={8} className="dept-member-table__empty">暂无数据</td></tr>}
                      {!membersLoading && displayMembers.map((m) => (
                        <tr key={m.id}>
                          <td className="dept-member-table__td--name">{m.realName || "-"}</td>
                          <td>{GENDER_LABELS[m.gender] || "未知"}</td>
                          <td>{m.position || "-"}</td>
                          <td>{m.phone || "-"}</td>
                          <td>{m.email || "-"}</td>
                          <td className="dept-member-table__td--dept">{m.department || "-"}</td>
                          <td><span className={`dept-member-status ${m.status === "0" ? "dept-member-status--active" : "dept-member-status--disabled"}`}>{STATUS_LABELS[m.status] || "未知"}</span></td>
                          <td className="dept-member-table__td--time">{m.createdAt || "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              {!membersLoading && !membersError && membersTotal > 0 && (
                <div className="dept-member-panel__pagination">
                  <DataAdminPagination currentPage={currentPage} pageCount={pageCount} pageSize={pageSize} total={membersTotal} onPageChange={setCurrentPage} onPageSizeChange={() => {}} />
                </div>
              )}
            </>
          )}

          {!selectedPath && (
            <div className="dept-member-panel__placeholder">
              <Icon name="org" size={40} />
              <p>请从左侧组织架构中选择一个部门查看成员</p>
            </div>
          )}
        </div>
      </div>

      {/* 新增部门弹窗 */}
      {isAddModalOpen && (
        <div className="dept-modal-overlay" onClick={() => !addBusy && setIsAddModalOpen(false)}>
          <div className="dept-modal" onClick={(e) => e.stopPropagation()}>
            <div className="dept-modal__header">
              <h3>新增部门</h3>
              <button type="button" className="dept-modal__close" onClick={() => !addBusy && setIsAddModalOpen(false)}>×</button>
            </div>
            <div className="dept-modal__body">
              <div className="dept-modal__field">
                <label>上级部门</label>
                <input type="text" disabled value={addParentName || "顶级部门"} />
              </div>
              <div className="dept-modal__field">
                <label>部门名称 <span className="dept-modal__required">*</span></label>
                <input type="text" placeholder="请输入部门名称（2-30字符）" value={addDeptName} onChange={(e) => setAddDeptName(e.target.value)} autoFocus />
              </div>
              <div className="dept-modal__field">
                <label>显示顺序</label>
                <input type="number" min={1} value={addOrderNum} onChange={(e) => setAddOrderNum(parseInt(e.target.value) || 1)} />
              </div>
              {addError && <div className="dept-modal__error">{addError}</div>}
            </div>
            <div className="dept-modal__footer">
              <button type="button" className="dept-modal__btn dept-modal__btn--cancel" onClick={() => setIsAddModalOpen(false)} disabled={addBusy}>取消</button>
              <button type="button" className="dept-modal__btn dept-modal__btn--confirm" onClick={handleSubmitAdd} disabled={addBusy}>
                {addBusy ? "提交中…" : "确定"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- 树节点递归渲染 ----

type TreeNodeListProps = {
  nodes: FlatTreeNode[];
  depth: number;
  expandedIds: Set<string>;
  selectedPath: string;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
  onAdd: (parentPath: string, parentName: string) => void;
  onDelete: (nodePath: string, nodeName: string) => void;
  deletingPath: string | null;
  canDelete: boolean;
};

const LEVEL_COLORS = [
  "var(--dept-level-1, #3b82f6)",
  "var(--dept-level-2, #f59e0b)",
  "var(--dept-level-3, #10b981)",
  "var(--dept-level-4, #8b5cf6)",
];

function TreeNodeList({ nodes, depth, expandedIds, selectedPath, onToggle, onSelect, onAdd, onDelete, deletingPath, canDelete }: TreeNodeListProps) {
  return (
    <>
      {nodes.map((node) => {
        const hasChildren = node.children.length > 0;
        const isExpanded = expandedIds.has(node.path);
        const isSelected = selectedPath === node.path;
        const color = LEVEL_COLORS[depth] ?? LEVEL_COLORS[3];
        const canAddChild = depth < 3;
        const isDeleting = deletingPath === node.path;

        return (
          <div key={node.path} className="dept-tree-node-group">
            <div
              className={`dept-tree-node ${isSelected ? "is-selected" : ""}`}
              style={{ paddingLeft: 8 + depth * 16 }}
              role="button"
              tabIndex={0}
              onClick={() => onSelect(node.path)}
              onKeyDown={(e) => { if (e.key === "Enter") onSelect(node.path); }}
            >
              {hasChildren ? (
                <button type="button" className="dept-tree-node__toggle" onClick={(e) => { e.stopPropagation(); onToggle(node.path); }}>
                  <Icon name="chevron" size={14} className={`dept-tree-node__chevron ${isExpanded ? "is-expanded" : ""}`} />
                </button>
              ) : (
                <span className="dept-tree-node__toggle dept-tree-node__toggle--placeholder" />
              )}

              <span className="dept-tree-node__icon" style={{ color }}>
                {depth === 0 ? <Icon name="building" size={17} /> : depth === 1 ? <Icon name="org" size={17} /> : <Icon name="network" size={17} />}
              </span>

              <span className="dept-tree-node__name">{node.name}</span>

              {/* 所有层级都可由超级管理员删除；父级删除时会一并清理下属部门。 */}
              {(canAddChild || (canDelete && node.deptId > 0)) && (
                <span className="dept-tree-node__actions">
                  {canAddChild && (
                    <button type="button" title="添加子部门" className="dept-tree-node__action dept-tree-node__action--add" disabled={isDeleting} onClick={(e) => { e.stopPropagation(); onAdd(node.path, node.name); }}>
                      <Icon name="plus" size={14} />
                    </button>
                  )}
                  {canDelete && node.deptId > 0 && (
                    <button type="button" title="删除该部门及其下属部门（仅超级管理员）" className="dept-tree-node__action dept-tree-node__action--delete" disabled={deletingPath !== null} onClick={(e) => { e.stopPropagation(); onDelete(node.path, node.name); }}>
                      <Icon name="x" size={14} />
                    </button>
                  )}
                </span>
              )}

              <span className="dept-tree-node__meta">
                <span className="dept-tree-node__level" style={{ color }}>{getLevelLabel(depth)}</span>
              </span>
            </div>

            {hasChildren && isExpanded && (
              <TreeNodeList nodes={node.children} depth={depth + 1} expandedIds={expandedIds} selectedPath={selectedPath} onToggle={onToggle} onSelect={onSelect} onAdd={onAdd} onDelete={onDelete} deletingPath={deletingPath} canDelete={canDelete} />
            )}
          </div>
        );
      })}
    </>
  );
}
