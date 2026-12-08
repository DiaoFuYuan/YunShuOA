import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DeleteConfirmModal } from "../../common/DeleteConfirmModal";
import { Icon } from "../../common/Icon";
import { DataAdminPagination } from "../../common/DataAdminPagination";
import { Modal } from "../../common/Modal";
import {
  ModalForm,
  ModalFormField,
  ModalFormFooter,
  ModalFormSection,
  ModalFieldIcon,
} from "../../common/ModalForm";
import type { UserManagementTab } from "../../common/Layout";
import { beginMutationActivity, buildApiUrl } from "../Api/shared/ApiBaseClient";
import {
  MARKET_COMPANY_FILTERS,
  matchesMarketCompanyDepartment,
  type MarketCompanyFilter,
} from "../Api/shared/MarketCompanyFilter";
import {
  changeManagedUserStatus,
  checkManagedUserPhone,
  clearManagedMarketUsersCache,
  createManagedUser,
  deleteManagedUser,
  deleteManagedUsers,
  downloadManagedUserImportTemplate,
  fetchCachedManagedMarketUsers,
  fetchManagedUserRoles,
  fetchMarketDepartments,
  getCachedManagedMarketUsers,
  importManagedUsers,
  resetManagedUserPassword,
  resetManagedUserPasswords,
  updateManagedUser,
  userDisplayName,
  type ManagedUser,
  type ManagedUserPayload,
  type MarketDepartment,
  type ManagedRoleOption,
  type PersonnelType,
} from "../Api/UserApi";
import {
  exportManagedUsers,
  prepareManagedUserImportFile,
} from "./UserImportExport";
import { matchesManagedUserSearch } from "./userSearch";

function displayDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  return value.replace("T", " ").slice(0, 19);
}

type UserManagementProps = {
  activeTab: UserManagementTab;
  currentUserIdentity?: string | null;
  currentUserDepartment?: string | null;
};

type UserFormState = {
  account: string;
  departmentPath: string;
  email: string;
  gender: string;
  nickname: string;
  password: string;
  phone: string;
  postType: string;
  realName: string;
  roleIds: number[];
  status: "0" | "1";
  workOrderNo: string;
};

const EMPTY_FORM: UserFormState = {
  account: "",
  departmentPath: "",
  email: "",
  gender: "未知",
  nickname: "",
  password: "",
  phone: "",
  postType: "",
  realName: "",
  roleIds: [],
  status: "0",
  workOrderNo: "",
};

let marketDepartmentCache: MarketDepartment[] | null = null;

// 用户资料也可能被其他管理员或后台任务直接修改。当前页面可见时定时拉取，
// 保留 15 秒窗口，避免用高频全量列表请求给后端造成额外压力。
const USER_DATA_SYNC_INTERVAL_MS = 15_000;

type UserLoadOptions = {
  forceRefresh?: boolean;
  background?: boolean;
};

export function UserManagement({ activeTab, currentUserIdentity, currentUserDepartment }: UserManagementProps) {
  const workType: PersonnelType = activeTab === "owned" ? "0" : "1";
  const personnelLabel = activeTab === "owned" ? "自有人员" : "三方人员";
  const [allUsers, setAllUsers] = useState<ManagedUser[]>(() => getCachedManagedMarketUsers() ?? []);
  const [departments, setDepartments] = useState<MarketDepartment[]>(() => marketDepartmentCache ?? []);
  const [roleOptions, setRoleOptions] = useState<ManagedRoleOption[]>([]);
  const [keywordInput, setKeywordInput] = useState("");
  const [keyword, setKeyword] = useState("");
  const [status, setStatus] = useState("");
  const [selectedCompany, setSelectedCompany] = useState<MarketCompanyFilter>("全部");
  const [pageNum, setPageNum] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [loading, setLoading] = useState(() => getCachedManagedMarketUsers() === null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [openActionId, setOpenActionId] = useState<number | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkDeleteRequest, setBulkDeleteRequest] = useState<number[] | null>(null);
  const [bulkDeleteBusy, setBulkDeleteBusy] = useState(false);
  const [bulkDeleteError, setBulkDeleteError] = useState<string | null>(null);
  const [bulkResetRequest, setBulkResetRequest] = useState<number[] | null>(null);
  const [bulkResetBusy, setBulkResetBusy] = useState(false);
  const [bulkResetError, setBulkResetError] = useState<string | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<UserFormState>(EMPTY_FORM);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [resetUser, setResetUser] = useState<ManagedUser | null>(null);
  const [resetPassword, setResetPassword] = useState("");
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState("");
  const [originalPhone, setOriginalPhone] = useState("");
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneChecking, setPhoneChecking] = useState(false);
  const [selectedDeptLevel3, setSelectedDeptLevel3] = useState("");
  const [selectedDeptLevel4, setSelectedDeptLevel4] = useState("");
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const userLoadRequestRef = useRef(0);
  const userSyncInFlightRef = useRef(false);

  const users = useMemo(
    () => allUsers.filter((user) => user.workType === workType),
    [allUsers, workType],
  );

  // 权限判断：当前用户是否为系统管理员
  const isCurrentUserAdmin = useMemo(() => {
    if (!currentUserIdentity) return false;
    return currentUserIdentity === "admin"
      || currentUserIdentity === "super_admin"
      || currentUserIdentity === "system_admin";
  }, [currentUserIdentity]);

  // 专业管理员的数据范围是本人服务中心，不能在用户管理中指定/更改归属部门
  const isCurrentUserSpecialtyAdmin = useMemo(
    () => currentUserIdentity === "market_specialty_admin",
    [currentUserIdentity],
  );

  // 专业管理员编辑/新增时归属部门下拉整体锁定
  const deptLocked = isCurrentUserSpecialtyAdmin;

  // 当前登录管理员的部门有时只返回“蓬溪分公司”，用户列表则返回完整部门路径。
  // 统一提取区县公司名称后比较，避免完整路径层级不同造成误判。
  function extractDistrictName(departmentPath: string): string {
    const parts = departmentPath.split(/\s*\/\s*/).map((s) => s.trim()).filter(Boolean);
    if (parts.length === 0) return "";
    const marketIndex = parts.findIndex((part) => part === "市场部");
    const rawDistrict = marketIndex > 0
      ? parts[marketIndex - 1]
      : parts.length >= 2
        ? parts[1]
        : parts[0];
    // 归属字段在不同接口中可能返回“射洪市”或“射洪分公司”，统一成同一比较键。
    return rawDistrict
      .replace(/(分公司|市|县|区)$/u, "")
      .trim();
  }

  // 当前用户所属区县公司名称（如“蓬溪分公司”）
  const currentUserDistrictName = useMemo(() => {
    if (!currentUserDepartment) return "";
    return extractDistrictName(currentUserDepartment);
  }, [currentUserDepartment]);

  // 判断当前用户能否操作（编辑/删除/启停/重置密码）目标用户
  const canModifyUser = useCallback((user: ManagedUser): boolean => {
    if (isCurrentUserAdmin) return true;
    if (!currentUserDistrictName) return false;
    const targetName = extractDistrictName(user.department ?? "");
    return !!targetName && targetName === currentUserDistrictName;
  }, [isCurrentUserAdmin, currentUserDistrictName]);

  // 解析部门路径，构建级联下拉数据
  // 第一级：市场部节点（如 "遂宁分公司 / 船山分公司 / 市场部"）
  // 第二级：市场部下的服务中心（如 "凯旋服务中心"、"九莲服务中心"）
  const level3Departments = useMemo(() => {
    // 只取 name === "市场部" 的节点作为第一级选项
    return departments
      .filter((dept) => dept.name === "市场部")
      .map((dept) => ({
        path: dept.path,
        label: dept.path,
        id: dept.id,
      }));
  }, [departments]);

  const level4Departments = useMemo(() => {
    if (!selectedDeptLevel3) return [];
    // 找出以选中市场部路径开头的子部门（服务中心）
    return departments
      .filter((dept) => dept.name !== "市场部" && dept.path.startsWith(selectedDeptLevel3 + " / "))
      .map((dept) => {
        const parts = dept.path.split(" / ").map((s) => s.trim());
        // 只取市场部之后的部分作为显示名（如 "凯旋服务中心"）
        const selectedParts = selectedDeptLevel3.split(" / ").map((s) => s.trim());
        const name = parts.slice(selectedParts.length).join(" / ");
        return { path: dept.path, name, id: dept.id };
      });
  }, [departments, selectedDeptLevel3]);

  const loadUsers = useCallback(async (options: UserLoadOptions = {}) => {
    const { forceRefresh = false, background = false } = options;
    const requestId = userLoadRequestRef.current + 1;
    userLoadRequestRef.current = requestId;
    const cachedRows = getCachedManagedMarketUsers();
    if (cachedRows && !forceRefresh) setAllUsers(cachedRows);
    if (!background) {
      setLoading(forceRefresh || cachedRows === null);
      setOpenActionId(null);
      setSelectedIds(new Set());
      setErrorMessage(null);
    }
    try {
      const rows = await fetchCachedManagedMarketUsers({ forceRefresh });
      if (requestId !== userLoadRequestRef.current) return;
      setAllUsers(rows);
      if (background) {
        // 后台同步不应打断当前选择；仅清除已经从数据库删除的用户。
        const currentIds = new Set(rows.map((user) => user.id));
        setSelectedIds((selected) => new Set(
          Array.from(selected).filter((userId) => currentIds.has(userId)),
        ));
      }
    } catch (error) {
      if (requestId !== userLoadRequestRef.current) return;
      if (!background) {
        setErrorMessage(error instanceof Error ? error.message : "获取用户列表失败");
      }
    } finally {
      if (!background && requestId === userLoadRequestRef.current) {
        setLoading(false);
      }
    }
  }, []);

  // 所有会改变用户数据的操作完成后，都强制重新请求后端列表，避免继续展示旧缓存。
  async function refreshUsersAfterMutation() {
    const releaseMutationActivity = beginMutationActivity();
    setOpenActionId(null);
    setSelectedIds(new Set());
    try {
      await loadUsers({ forceRefresh: true });
    } finally {
      // 等最新列表请求完成后再解除全局遮罩，避免提交成功但页面仍显示旧数据。
      releaseMutationActivity();
    }
  }

  useEffect(() => {
    // 即使有会话缓存，重新进入用户管理也先在后台核对一次，避免缓存跨页面停留后继续展示旧资料。
    void loadUsers({
      forceRefresh: true,
      background: getCachedManagedMarketUsers() !== null,
    });
    return () => {
      userLoadRequestRef.current += 1;
    };
  }, [loadUsers]);

  // 数据库可由其他会话、后台导入等渠道改动，不能只依赖本页提交后的刷新。
  // 页面退到后台或正在编辑时暂停：前者避免无意义请求，后者避免用新列表打断表单操作。
  useEffect(() => {
    const syncUsers = async () => {
      if (
        document.visibilityState !== "visible"
        || formMode !== null
        || resetUser !== null
        || formBusy
        || bulkDeleteBusy
        || bulkResetBusy
        || importBusy
        || userSyncInFlightRef.current
      ) return;

      userSyncInFlightRef.current = true;
      try {
        await loadUsers({ forceRefresh: true, background: true });
      } finally {
        userSyncInFlightRef.current = false;
      }
    };

    const syncWhenVisible = () => {
      if (document.visibilityState === "visible") void syncUsers();
    };

    const timer = window.setInterval(() => void syncUsers(), USER_DATA_SYNC_INTERVAL_MS);
    window.addEventListener("focus", syncWhenVisible);
    document.addEventListener("visibilitychange", syncWhenVisible);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", syncWhenVisible);
      document.removeEventListener("visibilitychange", syncWhenVisible);
    };
  }, [bulkDeleteBusy, bulkResetBusy, formBusy, formMode, importBusy, loadUsers, resetUser]);

  async function handleManualRefresh() {
    // 手动刷新是用户明确要求读取最新数据库数据的动作：所有用户/部门缓存一并失效，
    // 不能只绕过用户列表缓存而继续使用旧部门树。
    marketDepartmentCache = null;
    clearManagedMarketUsersCache();
    setDepartments([]);
    try {
      await Promise.all([
        loadUsers({ forceRefresh: true }),
        fetchMarketDepartments().then((rows) => {
          marketDepartmentCache = rows;
          setDepartments(rows);
        }),
      ]);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "刷新部门数据失败");
    }
  }

  useEffect(() => {
    setPageNum(1);
    setKeyword("");
    setKeywordInput("");
    setStatus("");
    setSelectedCompany("全部");
    setFormMode(null);
    setResetUser(null);
    setOpenActionId(null);
    setSelectedIds(new Set());
    setBulkDeleteRequest(null);
    setBulkDeleteError(null);
  }, [workType]);

  useEffect(() => {
    if (marketDepartmentCache) {
      setDepartments(marketDepartmentCache);
      return;
    }
    let cancelled = false;
    void fetchMarketDepartments()
      .then((rows) => {
        marketDepartmentCache = rows;
        if (!cancelled) setDepartments(rows);
      })
      .catch(() => {
        if (!cancelled) setDepartments([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 3000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const filteredUsers = useMemo(() => {
    return users.filter((user) => {
      if (status && user.status !== status) return false;
      if (!matchesMarketCompanyDepartment(user.department, selectedCompany)) return false;
      return matchesManagedUserSearch(user, keyword);
    });
  }, [keyword, selectedCompany, status, users]);

  const pageCount = Math.max(1, Math.ceil(filteredUsers.length / pageSize));
  const visibleUsers = filteredUsers.slice((pageNum - 1) * pageSize, pageNum * pageSize);
  const enabledCount = filteredUsers.filter((user) => user.status === "0").length;
  const selectedCount = selectedIds.size;
  const modifiableVisibleUsers = useMemo(
    () => visibleUsers.filter((user) => canModifyUser(user)),
    [visibleUsers, canModifyUser],
  );
  const allVisibleSelected = modifiableVisibleUsers.length > 0
    && modifiableVisibleUsers.every((user) => selectedIds.has(user.id));
  const someVisibleSelected = modifiableVisibleUsers.some((user) => selectedIds.has(user.id));

  useEffect(() => {
    setPageNum((current) => Math.min(current, pageCount));
  }, [pageCount]);

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected && !allVisibleSelected;
    }
  }, [allVisibleSelected, someVisibleSelected]);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [keyword, pageNum, pageSize, selectedCompany, status]);

  function updateForm(field: keyof UserFormState, value: string) {
    setForm((current) => {
      const next = { ...current, [field]: value };
      // 用户账号自动同步手机号
      if (field === "phone" && formMode === "create") {
        next.account = value.trim();
      }
      return next;
    });
    if (field === "phone") setPhoneError(null);
  }

  function toggleRole(roleId: number) {
    setForm((current) => ({
      ...current,
      roleIds: current.roleIds.includes(roleId)
        ? current.roleIds.filter((id) => id !== roleId)
        : [...current.roleIds, roleId],
    }));
  }

  function openCreateForm() {
    setEditingId(null);
    setFormError(null);
    setOriginalPhone("");
    setPhoneError(null);
    setForm({
      ...EMPTY_FORM,
      departmentPath: departments[0]?.path ?? "",
    });
    // 初始化级联下拉
    const firstDept = departments[0];
    if (firstDept) {
      const parts = firstDept.path.split(" / ").map((s) => s.trim());
      const defaultLevel3 = parts.length >= 3 ? parts.slice(0, 3).join(" / ") : "";
      // 专业管理员新增时归属部门固定为本人的服务中心
      if (isCurrentUserSpecialtyAdmin) {
        const ownCenter = resolveOwnMarketCenter(currentUserDepartment, departments);
        if (ownCenter) {
          setSelectedDeptLevel3(ownCenter.level3Path);
          setSelectedDeptLevel4(ownCenter.level4Path);
          setForm((current) => ({ ...current, departmentPath: ownCenter.level4Path }));
          setFormMode("create");
          void loadCreateRoleOptions();
          return;
        }
        // 解析不到本人服务中心时按区县锁定兜底（下拉仍不可改）
      }
      // 市场管理员创建时自动锁定为自己的区县
      if (!isCurrentUserAdmin && currentUserDistrictName) {
        const ownDept = level3Departments.find((dept) => {
          return extractDistrictName(dept.path) === currentUserDistrictName;
        });
        if (ownDept) {
          setSelectedDeptLevel3(ownDept.path);
          setSelectedDeptLevel4("");
          setFormMode("create");
          void loadCreateRoleOptions();
          return;
        }
      }
      setSelectedDeptLevel3(defaultLevel3);
      setSelectedDeptLevel4(firstDept.path);
    } else {
      setSelectedDeptLevel3("");
      setSelectedDeptLevel4("");
    }
    setFormMode("create");
    void loadCreateRoleOptions();
  }

  async function loadCreateRoleOptions() {
    if (roleOptions.length > 0) return;
    const referenceUser = users[0] ?? allUsers[0];
    if (!referenceUser) {
      setRoleOptions([]);
      return;
    }
    try {
      const roles = await fetchManagedUserRoles(referenceUser.id);
      setRoleOptions(roles.map((role) => ({ ...role, selected: false })));
    } catch {
      setRoleOptions([]);
    }
  }

  async function openEditForm(user: ManagedUser) {
    const selectedDepartment = departments.find((item) => item.id === user.deptId)
      ?? departments.find((item) => normalizePath(item.path) === normalizePath(user.department ?? ""));
    setEditingId(user.id);
    setFormError(null);
    setOriginalPhone(user.phone ?? "");
    setPhoneError(null);
    setForm({
      // 存量用户 user_name 可能为空，按"用户账号=手机号"的约定回退到手机号
      account: user.account || user.phone || "",
      departmentPath: selectedDepartment?.path ?? "",
      email: user.email ?? "",
      gender: displayGender(user.gender),
      nickname: user.nickname ?? "",
      password: "",
      phone: user.phone ?? "",
      postType: user.postType ?? "",
      realName: user.realName ?? "",
      roleIds: user.roleIds,
      status: user.status === "1" ? "1" : "0",
      workOrderNo: user.workOrderNo ?? "",
    });
    // 初始化级联下拉
    if (selectedDepartment) {
      const parts = selectedDepartment.path.split(" / ").map((s) => s.trim());
      setSelectedDeptLevel3(parts.length >= 3 ? parts.slice(0, 3).join(" / ") : "");
      setSelectedDeptLevel4(selectedDepartment.path);
    } else {
      setSelectedDeptLevel3("");
      setSelectedDeptLevel4("");
    }
    setFormMode("edit");
    try {
      const roles = await fetchManagedUserRoles(user.id);
      setRoleOptions(roles);
      setForm((current) => ({
        ...current,
        roleIds: roles.filter((role) => role.selected).map((role) => role.id),
      }));
    } catch {
      // 列表返回的 role_ids 仍可用于提交；角色详情失败不阻断编辑其他字段。
    }
  }

  function closeForm() {
    if (formBusy) return;
    setFormMode(null);
    setEditingId(null);
    setFormError(null);
    setPhoneError(null);
    setSelectedDeptLevel3("");
    setSelectedDeptLevel4("");
  }

  async function handlePhoneBlur() {
    const phone = form.phone.trim();
    if (!phone || phone === originalPhone.trim()) {
      setPhoneError(null);
      return;
    }
    setPhoneChecking(true);
    try {
      const exists = await checkManagedUserPhone(phone);
      setPhoneError(exists ? "该手机号码已存在" : null);
    } catch (error) {
      setPhoneError(error instanceof Error ? error.message : "手机号校验失败");
    } finally {
      setPhoneChecking(false);
    }
  }

  async function handleSubmit() {
    const selectedDepartment = departments.find((item) => item.path === form.departmentPath);
    if (!form.account.trim() || !form.realName.trim()) {
      setFormError("请填写用户账号和真实姓名");
      return;
    }
    if (!form.phone.trim()) {
      setPhoneError("请填写手机号码");
      return;
    }
    if (phoneChecking || phoneError) {
      setFormError(phoneChecking ? "正在校验手机号码，请稍后提交" : "请先处理手机号码校验问题");
      return;
    }
    if (!selectedDepartment) {
      setFormError("未找到可用的市场部，请先在组织架构中配置市场部部门节点");
      return;
    }
    if (form.phone.trim() !== originalPhone.trim()) {
      setPhoneChecking(true);
      try {
        const exists = await checkManagedUserPhone(form.phone.trim());
        if (exists) {
          setPhoneError("该手机号码已存在");
          setFormError("该手机号码已被其他用户占用");
          return;
        }
      } catch (error) {
        setFormError(error instanceof Error ? error.message : "手机号校验失败");
        return;
      } finally {
        setPhoneChecking(false);
      }
    }

    const payload: ManagedUserPayload = {
      account: form.account,
      deptId: selectedDepartment.id,
      email: form.email,
      gender: form.gender,
      nickname: form.nickname,
      password: form.password || "",
      phone: form.phone,
      postType: form.postType,
      realName: form.realName,
      roleIds: form.roleIds,
      status: form.status,
      workType,
      workOrderNo: form.workOrderNo,
    };

    setFormBusy(true);
    setFormError(null);
    try {
      if (formMode === "edit" && editingId !== null) {
        await updateManagedUser(editingId, payload);
        setNotice(`${personnelLabel}信息已更新`);
      } else {
        await createManagedUser(payload);
        setNotice(`${personnelLabel}已新增`);
      }
      closeFormAfterSave();
      await refreshUsersAfterMutation();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "保存用户失败");
    } finally {
      setFormBusy(false);
    }
  }

  async function handleStatusChange(user: ManagedUser) {
    const nextStatus: "0" | "1" = user.status === "0" ? "1" : "0";
    setBusyId(user.id);
    try {
      await changeManagedUserStatus(user.id, nextStatus);
      setNotice(`${userDisplayName(user)}已${nextStatus === "0" ? "启用" : "停用"}`);
      await refreshUsersAfterMutation();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "修改用户状态失败");
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(user: ManagedUser) {
    if (!window.confirm(`确认删除${personnelLabel}“${userDisplayName(user)}”吗？`)) return;
    setBusyId(user.id);
    try {
      await deleteManagedUser(user.id);
      setNotice(`${userDisplayName(user)}已删除`);
      await refreshUsersAfterMutation();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "删除用户失败");
    } finally {
      setBusyId(null);
    }
  }

  function handleSelectAll(checked: boolean) {
    setSelectedIds(checked
      ? new Set(visibleUsers.filter((user) => canModifyUser(user)).map((user) => user.id))
      : new Set());
  }

  function handleSelectOne(userId: number, checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (checked) next.add(userId);
      else next.delete(userId);
      return next;
    });
  }

  function handleDeleteSelected() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkDeleteError(null);
    setBulkDeleteRequest(ids);
  }

  function closeBulkDeleteModal() {
    if (bulkDeleteBusy) return;
    setBulkDeleteRequest(null);
    setBulkDeleteError(null);
  }

  async function confirmBulkDelete() {
    const ids = bulkDeleteRequest;
    if (!ids || ids.length === 0 || bulkDeleteBusy) return;

    setBulkDeleteBusy(true);
    setBulkDeleteError(null);
    try {
      await deleteManagedUsers(ids);
      setNotice(`已删除 ${ids.length} 名${personnelLabel}`);
      await refreshUsersAfterMutation();
      setBulkDeleteRequest(null);
    } catch (error) {
      setBulkDeleteError(error instanceof Error ? error.message : "批量删除用户失败");
    } finally {
      setBulkDeleteBusy(false);
    }
  }

  function handleResetSelectedPasswords() {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setBulkResetError(null);
    setBulkResetRequest(ids);
  }

  function closeBulkResetModal() {
    if (bulkResetBusy) return;
    setBulkResetRequest(null);
    setBulkResetError(null);
  }

  async function confirmBulkResetPasswords() {
    const ids = bulkResetRequest;
    if (!ids || ids.length === 0 || bulkResetBusy) return;

    setBulkResetBusy(true);
    setBulkResetError(null);
    try {
      // 后端统一套用参数配置 sys.user.initPassword（当前 112233）
      const message = await resetManagedUserPasswords(ids);
      setNotice(message || `已将 ${ids.length} 名${personnelLabel}的密码重置为初始密码`);
      setBulkResetRequest(null);
      // WHY 不调 refreshUsersAfterMutation：密码不参与列表任何字段的展示，
      // 重拉只会串行请求多页全量用户（每页 250 条 + AES 解密），
      // 把「正在更新数据」遮罩多挂 2~3 秒，而页面数据没有任何变化。
      setSelectedIds(new Set());
    } catch (error) {
      setBulkResetError(error instanceof Error ? error.message : "批量重置用户密码失败");
    } finally {
      setBulkResetBusy(false);
    }
  }

  async function handleResetPassword() {
    if (!resetUser) return;
    if (resetPassword.length < 6) {
      setFormError("新密码至少需要 6 位");
      return;
    }
    if (resetPassword !== resetPasswordConfirm) {
      setFormError("两次输入的密码不一致");
      return;
    }
    setFormBusy(true);
    setFormError(null);
    try {
      await resetManagedUserPassword(resetUser.id, resetPassword);
      setNotice(`${userDisplayName(resetUser)}的密码已重置`);
      setResetUser(null);
      setResetPassword("");
      setResetPasswordConfirm("");
      await refreshUsersAfterMutation();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "重置密码失败");
    } finally {
      setFormBusy(false);
    }
  }

  function closeResetPasswordModal() {
    if (formBusy) return;
    setResetUser(null);
    setResetPassword("");
    setResetPasswordConfirm("");
    setFormError(null);
  }

  async function handleExport() {
    if (loading || exportBusy || importBusy) return;
    setExportBusy(true);
    try {
      exportManagedUsers(users, workType);
      setNotice(`已开始下载${users.length}名${personnelLabel}信息`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导出用户失败");
    } finally {
      setExportBusy(false);
    }
  }

  async function handleDownloadTemplate() {
    try {
      await downloadManagedUserImportTemplate();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "下载模板失败");
    }
  }

  async function handleImportFile(file: File | null) {
    if (!file) return;
    setImportBusy(true);
    try {
      const prepared = await prepareManagedUserImportFile(file);
      const message = await importManagedUsers(prepared.file);
      setNotice(`${message}，已提交 ${prepared.rowCount} 条用户数据`);
      await refreshUsersAfterMutation();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "导入用户失败");
    } finally {
      setImportBusy(false);
      if (importInputRef.current) importInputRef.current.value = "";
    }
  }

  function closeFormAfterSave() {
    setFormMode(null);
    setEditingId(null);
    setFormError(null);
    setPhoneError(null);
  }

  return (
    <section className="user-management-page data-report-page">
      {notice && <div className="user-management-toast" role="status">{notice}</div>}
      <div className="data-admin-surface">
        <div className="data-admin-filter form-data-filter user-management-filter">
          <label className="form-data-field">
            <span className="form-data-label">所属部门</span>
            <select
              className="form-data-control"
              value={selectedCompany}
              onChange={(event) => {
                setSelectedCompany(event.target.value as MarketCompanyFilter);
                setPageNum(1);
              }}
            >
              {MARKET_COMPANY_FILTERS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </label>
          <label className="form-data-field">
            <span className="form-data-label">账号状态</span>
            <select className="form-data-control" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">全部状态</option>
              <option value="0">正常</option>
              <option value="1">停用</option>
            </select>
          </label>
          <label className="form-data-field">
            <span className="form-data-label">关键词</span>
            <input
              className="form-data-control"
              value={keywordInput}
              onChange={(event) => setKeywordInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  setKeyword(keywordInput);
                  setPageNum(1);
                }
              }}
              placeholder="账号、姓名、手机号；多个号码用逗号或冒号分隔"
            />
          </label>
          <button className="form-data-button form-data-button--outline" onClick={() => {
            setKeyword(keywordInput);
            setPageNum(1);
          }} type="button">查询</button>
          <button className="form-data-button form-data-button--neutral" onClick={() => {
            setKeywordInput("");
            setKeyword("");
            setStatus("");
            setSelectedCompany("全部");
            setPageNum(1);
          }} type="button">重置</button>
        </div>

        <div className="data-admin-table-card">
          <div className="data-admin-toolbar">
            <div className="form-data-actions">
              <button className="form-data-button form-data-button--primary" onClick={openCreateForm} type="button">
                <Icon name="plus" size={14} />
                新增{personnelLabel}
              </button>
              {/* 批量操作只在勾选了用户后才出现，未选中时不占位 */}
              {selectedCount > 0 && (
                <>
                  <button
                    className="form-data-button form-data-button--danger"
                    disabled={loading || bulkDeleteBusy || bulkResetBusy || busyId !== null}
                    onClick={handleDeleteSelected}
                    type="button"
                  >
                    批量删除（{selectedCount}）
                  </button>
                  <button
                    className="form-data-button form-data-button--outline"
                    disabled={loading || bulkDeleteBusy || bulkResetBusy || busyId !== null}
                    onClick={handleResetSelectedPasswords}
                    title="将选中用户的登录密码统一重置为初始密码"
                    type="button"
                  >
                    <Icon name="shieldCheck" size={14} />
                    批量修改密码（{selectedCount}）
                  </button>
                </>
              )}
              <button className="form-data-button form-data-button--neutral" disabled={loading} onClick={() => void handleManualRefresh()} type="button">
                <Icon name="refresh" size={14} />
                刷新
              </button>
              <button className="form-data-button form-data-button--neutral" disabled={loading || exportBusy || importBusy || users.length === 0} onClick={() => void handleExport()} title="下载当前人员类型全部已加载用户（包含所有分页）" type="button">
                <Icon name="download" size={14} />
                {exportBusy ? "导出中..." : "导出"}
              </button>
              <button className="form-data-button form-data-button--neutral" disabled={loading || exportBusy || importBusy} onClick={() => importInputRef.current?.click()} title="导入用户：以手机号为准，号码已存在的用户按表格内容更新" type="button">
                <Icon name="upload" size={14} />
                {importBusy ? "导入中..." : "导入"}
              </button>
              <button className="form-data-button form-data-button--success-soft" disabled={loading || importBusy} onClick={() => void handleDownloadTemplate()} type="button">
                <Icon name="template" size={14} />
                下载模板
              </button>
              <input
                ref={importInputRef}
                accept=".xlsx,.xls"
                className="user-management-import-input"
                onChange={(event) => void handleImportFile(event.target.files?.[0] ?? null)}
                type="file"
              />
            </div>
            <div className="data-admin-summary" aria-label={`${personnelLabel}统计`}>
              <span>{selectedCompany}</span>
              <span>总计 {filteredUsers.length}</span>
              <span>正常 {enabledCount}</span>
              <span>停用 {filteredUsers.length - enabledCount}</span>
            </div>
          </div>

          <div className="data-admin-table-wrap">
            <table className="data-admin-table user-management-table">
              <thead>
                <tr>
                  <th className="data-admin-table__check">
                    <input
                      ref={selectAllRef}
                      aria-label={`选择本页全部${personnelLabel}`}
                      checked={allVisibleSelected}
                      disabled={loading || bulkDeleteBusy || bulkResetBusy || modifiableVisibleUsers.length === 0}
                      onChange={(event) => handleSelectAll(event.target.checked)}
                      type="checkbox"
                    />
                  </th>
                  <th>用户头像</th>
                  <th>用户账号</th>
                  <th>用户昵称</th>
                  <th>真实姓名</th>
                  <th>人员工号</th>
                  <th>性别</th>
                  <th>用户角色</th>
                  <th>部门</th>
                  <th>职位类型</th>
                  <th>用工类型</th>
                  <th>手机号码</th>
                  <th>邮箱</th>
                  <th>状态</th>
                  <th>最后登录</th>
                  <th>创建时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {visibleUsers.map((user) => {
                  const rowCanModify = canModifyUser(user);
                  return (
                  <tr className={selectedIds.has(user.id) ? "is-selected" : undefined} key={user.id}>
                    <td className="data-admin-table__check">
                      <input
                        aria-label={`选择用户 ${userDisplayName(user)}`}
                        checked={selectedIds.has(user.id)}
                        disabled={bulkDeleteBusy || bulkResetBusy || busyId === user.id || !rowCanModify}
                        onChange={(event) => handleSelectOne(user.id, event.target.checked)}
                        title={rowCanModify ? undefined : "您没有权限操作该区县用户"}
                        type="checkbox"
                      />
                    </td>
                    <td>
                      <span className="user-management-avatar">
                        {user.avatar
                          ? <img alt="" src={resolveAvatarUrl(user.avatar)} />
                          : userDisplayName(user).slice(0, 1)}
                      </span>
                    </td>
                    <td>{user.account || "-"}</td>
                    <td>{user.nickname || "-"}</td>
                    <td><strong>{user.realName || "-"}</strong></td>
                    <td><span className="data-admin-table__ellipsis" title={user.workOrderNo ?? undefined}>{user.workOrderNo || "-"}</span></td>
                    <td>{displayGender(user.gender)}</td>
                    <td>{user.role || "-"}</td>
                    <td><span className="data-admin-table__ellipsis" title={user.department ?? "市场部"}>{user.department ?? "市场部"}</span></td>
                    <td>{user.postType || "-"}</td>
                    <td>{user.workType === "0" ? "自有人员" : "三方人员"}</td>
                    <td>{user.phone || "-"}</td>
                    <td>{user.email || "-"}</td>
                    <td><span className={`data-admin-status ${user.status === "0" ? "is-success" : "is-danger"}`}>{user.status === "0" ? "正常" : "停用"}</span></td>
                    <td>{displayDateTime(user.lastLogin)}</td>
                    <td>{displayDateTime(user.createdAt)}</td>
                    <td className="data-admin-table__action-cell">
                      <UserActionMenu
                        canModify={rowCanModify}
                        disabled={bulkDeleteBusy || bulkResetBusy || busyId === user.id}
                        open={openActionId === user.id}
                        statusLabel={user.status === "0" ? "停用" : "启用"}
                        onDelete={() => {
                          setOpenActionId(null);
                          void handleDelete(user);
                        }}
                        onEdit={() => {
                          setOpenActionId(null);
                          void openEditForm(user);
                        }}
                        onResetPassword={() => {
                          setOpenActionId(null);
                          setFormError(null);
                          setResetPassword("");
                          setResetUser(user);
                        }}
                        onStatusChange={() => {
                          setOpenActionId(null);
                          void handleStatusChange(user);
                        }}
                        onToggle={() => setOpenActionId((current) => current === user.id ? null : user.id)}
                      />
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
            {loading && <div className="data-admin-state">正在加载{personnelLabel}...</div>}
            {!loading && errorMessage && <div className="data-admin-state is-error">{errorMessage}</div>}
            {!loading && !errorMessage && visibleUsers.length === 0 && <div className="data-admin-state">暂无市场部{personnelLabel}</div>}
          </div>

          <DataAdminPagination
            currentPage={pageNum}
            disabled={loading}
            onPageChange={setPageNum}
            onPageSizeChange={(nextPageSize) => {
              setSelectedIds(new Set());
              setPageSize(nextPageSize);
              setPageNum(1);
            }}
            pageCount={pageCount}
            pageSize={pageSize}
            total={filteredUsers.length}
          />
        </div>
      </div>

      <Modal
        className="edit-form-modal user-edit-modal"
        open={formMode !== null}
        title={formMode === "create" ? `新增${personnelLabel}` : `编辑${personnelLabel}`}
        titleIcon={<UserEditTitleIcon />}
        onClose={closeForm}
      >
        <ModalForm onSubmit={handleSubmit}>
          <ModalFormSection title="账号信息">
            <ModalFormField disabled hint="新增用户时，系统会自动使用手机号作为登录账号。" icon="user" label="用户账号" placeholder="新增时自动同步手机号" required value={form.account} onChange={() => undefined} />
            <ModalFormField disabled hint="根据真实姓名自动填充" icon="nickname" label="用户昵称" placeholder="自动填充" value={form.nickname} onChange={() => undefined} />
            <ModalFormField icon="realname" label="真实姓名" placeholder="请输入真实姓名" required value={form.realName} onChange={(value) => { updateForm("realName", value); updateForm("nickname", value); }} />
            <ModalFormField icon="order" label="人员工号" placeholder="请输入人员工号（可留空）" value={form.workOrderNo} onChange={(value) => updateForm("workOrderNo", value)} />
            <ModalFormField disabled icon="work" label="用工类型" value={personnelLabel} onChange={() => undefined} />
            <ModalFormField icon="phone" error={phoneError} inputType="tel" label="手机号码" onBlur={() => void handlePhoneBlur()} required value={form.phone} onChange={(value) => updateForm("phone", value)} />
            <ModalFormField icon="email" inputType="email" label="邮箱" value={form.email} onChange={(value) => updateForm("email", value)} />
            <ModalFormField icon="gender" label="性别" options={["未知", "男", "女"]} type="select" value={form.gender} onChange={(value) => updateForm("gender", value)} />
            <label className="modal-form__field modal-form__field--checkbox">
              <span className="modal-form__field-label">
                <ModalFieldIcon type="status" />
                账号状态
              </span>
              <div className="modal-form__checkbox-row">
                <label className={`modal-form__checkbox-item ${form.status === "0" ? "is-active" : ""}`}>
                  <input
                    type="checkbox"
                    checked={form.status === "0"}
                    onChange={(e) => updateForm("status", e.target.checked ? "0" : "1")}
                  />
                  <span>正常</span>
                </label>
                <label className={`modal-form__checkbox-item ${form.status === "1" ? "is-disabled" : ""}`}>
                  <input
                    type="checkbox"
                    checked={form.status === "1"}
                    onChange={(e) => updateForm("status", e.target.checked ? "1" : "0")}
                  />
                  <span>停用</span>
                </label>
              </div>
            </label>
            <ModalFormField icon="password" inputType="password" label="登录密码" placeholder="不设置默认为 112233" value={form.password} onChange={(value) => updateForm("password", value)} />
          </ModalFormSection>
          <ModalFormSection title="部门与职位信息">
            <label className="modal-form__field is-wide">
              <span className="modal-form__field-label">
                <ModalFieldIcon type="department" />
                归属部门
                <span className="modal-form__field-required">*</span>
              </span>
              <div className="department-cascade">
                <select
                  className="department-cascade__select"
                  disabled={(formMode === "create" && !isCurrentUserAdmin) || deptLocked}
                  value={selectedDeptLevel3}
                  onChange={(e) => {
                    setSelectedDeptLevel3(e.target.value);
                    setSelectedDeptLevel4("");
                  }}
                >
                  <option value="">请选择区县分公司</option>
                  {level3Departments.map((dept) => (
                    <option key={dept.path} value={dept.path}>{dept.label}</option>
                  ))}
                </select>
                <select
                  className="department-cascade__select"
                  disabled={!selectedDeptLevel3 || deptLocked}
                  value={selectedDeptLevel4}
                  onChange={(e) => {
                    setSelectedDeptLevel4(e.target.value);
                    const fullDept = level4Departments.find((d) => d.path === e.target.value);
                    if (fullDept) {
                      updateForm("departmentPath", fullDept.path);
                    }
                  }}
                >
                  <option value="">请先选择区县</option>
                  {level4Departments.map((dept) => (
                    <option key={dept.path} value={dept.path}>{dept.name}</option>
                  ))}
                </select>
              </div>
              <div style={{ marginTop: 8 }}>
                <label className="modal-form__field modal-form__field--checkbox modal-form__field--wide">
                  <span className="modal-form__field-label">
                    <ModalFieldIcon type="post" />
                    职位类型
                  </span>
                  <div className="modal-form__checkbox-grid">
                    {["普通员工", "班组长", "客户代表", "客户经理", "总监", "主任", "四级经理", "三级经理", "三级副经理", "二级经理", "直销", "随销"].map((option) => (
                      <label key={option} className="modal-form__checkbox-item">
                        <input
                          type="checkbox"
                          checked={form.postType === option}
                          onChange={(e) => updateForm("postType", e.target.checked ? option : "")}
                        />
                        <span>{option}</span>
                      </label>
                    ))}
                  </div>
                </label>
              </div>
            </label>
          </ModalFormSection>
          <ModalFormSection title="用户角色">
            <div className="user-role-options">
              {roleOptions.length > 0 ? roleOptions.map((role) => (
                <label key={role.id} className="user-role-option">
                  <input
                    checked={form.roleIds.includes(role.id)}
                    onChange={() => toggleRole(role.id)}
                    type="checkbox"
                  />
                  <span>{role.name}</span>
                </label>
              )) : <span className="user-role-options__empty">暂无可选角色</span>}
            </div>
          </ModalFormSection>
          {formError && <div className="user-form-error" role="alert">{formError}</div>}
          <ModalFormFooter>
            <button className="form-data-button form-data-button--neutral" disabled={formBusy} onClick={closeForm} type="button">取消</button>
            <button className="form-data-button form-data-button--primary" disabled={formBusy} type="submit">{formBusy ? "保存中..." : "保存"}</button>
          </ModalFormFooter>
        </ModalForm>
      </Modal>

      <Modal
        className="edit-form-modal user-password-modal"
        open={resetUser !== null}
        title="重置用户密码"
        titleIcon={<UserPasswordTitleIcon />}
        onClose={closeResetPasswordModal}
      >
        <ModalForm onSubmit={handleResetPassword}>
          <ModalFormSection title="安全设置">
            <ModalFormField hint="至少 6 位，建议使用字母与数字组合" icon="password" inputType="password" label="新密码" placeholder="请输入新密码" required value={resetPassword} onChange={setResetPassword} />
            <ModalFormField icon="password" inputType="password" label="确认密码" placeholder="请再次输入新密码" required value={resetPasswordConfirm} onChange={setResetPasswordConfirm} />
          </ModalFormSection>
          {formError && <div className="user-form-error" role="alert">{formError}</div>}
          <ModalFormFooter>
            <button className="form-data-button form-data-button--neutral" disabled={formBusy} onClick={closeResetPasswordModal} type="button">取消</button>
            <button className="form-data-button form-data-button--primary" disabled={formBusy} type="submit">{formBusy ? "提交中..." : "确认重置"}</button>
          </ModalFormFooter>
        </ModalForm>
      </Modal>

      {/* 批量修改密码：直接复用删除确认弹窗，保证两处样式完全一致 */}
      <DeleteConfirmModal
        open={bulkResetRequest !== null}
        title="批量修改密码"
        titleIcon={<Icon name="shieldCheck" size={16} />}
        message={`确定将选中的 ${bulkResetRequest?.length ?? 0} 名${personnelLabel}的密码修改为初始密码吗？`}
        confirmLabel="确认修改"
        busyLabel="修改中..."
        variant="primary"
        busy={bulkResetBusy}
        error={bulkResetError}
        onCancel={closeBulkResetModal}
        onConfirm={confirmBulkResetPasswords}
      />

      <DeleteConfirmModal
        open={bulkDeleteRequest !== null}
        itemName={`选中的 ${bulkDeleteRequest?.length ?? 0} 名${personnelLabel}`}
        description="删除后用户数据不可恢复。"
        busy={bulkDeleteBusy}
        error={bulkDeleteError}
        onCancel={closeBulkDeleteModal}
        onConfirm={confirmBulkDelete}
      />
    </section>
  );
}

function UserEditTitleIcon() {
  return (
    <svg
      aria-hidden="true"
      className="user-edit-modal__title-icon"
      fill="none"
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d="M8.5 7.25C8.5 5.18 10.18 3.5 12.25 3.5C14.32 3.5 16 5.18 16 7.25C16 9.32 14.32 11 12.25 11C10.18 11 8.5 9.32 8.5 7.25Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
      <path
        d="M5 18.25C5.82 15.83 8.31 14.5 12.25 14.5C14.31 14.5 15.98 14.86 17.21 15.65"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
      <path
        d="M15.75 18.98L19.97 14.76C20.43 14.3 21.17 14.3 21.63 14.76C22.09 15.22 22.09 15.96 21.63 16.42L17.4 20.65C17.13 20.92 16.8 21.12 16.44 21.22L14.75 21.68L15.21 19.99C15.31 19.63 15.5 19.3 15.75 18.98Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}

function UserPasswordTitleIcon() {
  return (
    <svg
      aria-hidden="true"
      className="user-password-modal__title-icon"
      fill="none"
      viewBox="0 0 24 24"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        height="10.5"
        rx="2.5"
        stroke="currentColor"
        strokeWidth="1.7"
        width="13"
        x="5.5"
        y="10.5"
      />
      <path
        d="M8.5 10.5V7.25C8.5 5.18 10.18 3.5 12.25 3.5C14.32 3.5 16 5.18 16 7.25V10.5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.7"
      />
      <circle
        cx="12.25"
        cy="15.25"
        r="1.6"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M12.25 16.85V18.9"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}

function displayGender(value: string | null): string {
  if (value === "0" || value === "男") return "男";
  if (value === "1" || value === "女") return "女";
  return "未知";
}

function UserActionMenu({
  canModify,
  disabled,
  onDelete,
  onEdit,
  onResetPassword,
  onStatusChange,
  onToggle,
  open,
  statusLabel,
}: {
  canModify: boolean;
  disabled: boolean;
  onDelete: () => void;
  onEdit: () => void;
  onResetPassword: () => void;
  onStatusChange: () => void;
  onToggle: () => void;
  open: boolean;
  statusLabel: "启用" | "停用";
}) {
  const actionDisabled = disabled || !canModify;
  return (
    <>
      <button
        aria-expanded={open}
        aria-label="更多操作"
        className="data-admin-action-trigger"
        disabled={disabled}
        onClick={onToggle}
        title={!canModify ? "您没有权限操作该区县用户" : undefined}
        type="button"
      >
        <Icon name="more" size={16} />
      </button>
      {open ? (
        <div className="data-admin-action-menu" role="menu">
          <button className="data-admin-action-item" disabled={actionDisabled} onClick={onEdit} role="menuitem" type="button">
            编辑
          </button>
          <button
            className={`data-admin-action-item${statusLabel === "启用" ? " is-success" : ""}`}
            disabled={actionDisabled}
            onClick={onStatusChange}
            role="menuitem"
            type="button"
          >
            {statusLabel}
          </button>
          <button className="data-admin-action-item" disabled={actionDisabled} onClick={onResetPassword} role="menuitem" type="button">
            重置密码
          </button>
          <button className="data-admin-action-item is-danger" disabled={actionDisabled} onClick={onDelete} role="menuitem" type="button">
            删除
          </button>
        </div>
      ) : null}
    </>
  );
}

function normalizePath(value: string): string {
  return value.split("/").map((item) => item.trim()).filter(Boolean).join("/");
}

// 从当前用户的部门路径解析其本人服务中心，用于专业管理员新增时锁定归属部门。
// 路径格式兼容 “遂宁分公司 / 船山分公司 / 市场部 / 富源服务中心” 与 “/” 分隔。
export function resolveOwnMarketCenter(
  departmentPath: string | null | undefined,
  departments: MarketDepartment[],
): { level3Path: string; level4Path: string } | null {
  if (!departmentPath) return null;
  const parts = normalizePath(departmentPath).split("/");
  const marketIndex = parts.indexOf("市场部");
  if (marketIndex < 0) return null;
  const level3Path = parts.slice(0, marketIndex + 1).join(" / ");
  const centerName = parts.slice(marketIndex + 1).join(" / ");
  if (!centerName) return null;
  const level3 = departments.find(
    (dept) => dept.name === "市场部" && normalizePath(dept.path) === normalizePath(level3Path),
  );
  if (!level3) return null;
  const level4 = departments.find(
    (dept) => dept.name !== "市场部"
      && normalizePath(dept.path).startsWith(normalizePath(level3.path) + "/")
      && dept.name === centerName,
  );
  if (!level4) return null;
  return { level3Path: level3.path, level4Path: level4.path };
}

function resolveAvatarUrl(value: string): string {
  if (/^(?:https?:)?\/\//i.test(value) || value.startsWith("data:")) return value;
  return buildApiUrl(value.startsWith("/") ? value : `/${value}`);
}
