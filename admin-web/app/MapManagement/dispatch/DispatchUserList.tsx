import { Icon } from "../../../common/Icon";
import { userDisplayName, type User } from "../../Api/Api";

type DispatchUserListProps = {
  filteredUsers: User[];
  keyword: string;
  selectedUserId: number | null;
  shouldLoadUsers: boolean;
  users: User[];
  usersHasMore: boolean;
  usersLoaded: boolean;
  usersLoading: boolean;
  usersLoadingMore: boolean;
  usersTotal: number;
  onLoadMore: () => void;
  onSelectUser: (userId: number) => void;
};

export function DispatchUserList({
  filteredUsers,
  keyword,
  selectedUserId,
  shouldLoadUsers,
  users,
  usersHasMore,
  usersLoaded,
  usersLoading,
  usersLoadingMore,
  usersTotal,
  onLoadMore,
  onSelectUser,
}: DispatchUserListProps) {
  return (
    <div className="dispatch-user-drawer__list">
      <div className="dispatch-user-drawer__list-head">
        <span>可派发人员</span>
        <strong>{usersLoaded ? usersTotal : "-"}</strong>
      </div>

      {usersLoading && !usersLoaded ? (
        <div className="dispatch-user-drawer__empty">加载中...</div>
      ) : !shouldLoadUsers ? (
        <div className="dispatch-user-drawer__empty">请选择区县分公司，或直接搜索姓名 / 账号 / 手机号 / 服务中心</div>
      ) : filteredUsers.length === 0 ? (
        <div className="dispatch-user-drawer__empty">
          {keyword ? "无匹配用户" : "暂无用户"}
        </div>
      ) : (
        <>
          {filteredUsers.map((user) => (
            <UserListItem
              key={user.id}
              isSelected={selectedUserId === user.id}
              user={user}
              onSelect={() => onSelectUser(user.id)}
            />
          ))}
          {usersHasMore && !keyword && (
            <button type="button" className="dispatch-user-drawer__load-more" onClick={onLoadMore} disabled={usersLoadingMore}>
              {usersLoadingMore ? "加载中..." : `加载更多 (${users.length} / ${usersTotal})`}
            </button>
          )}
        </>
      )}
    </div>
  );
}

function UserListItem({
  isSelected,
  onSelect,
  user,
}: {
  isSelected: boolean;
  onSelect: () => void;
  user: User;
}) {
  return (
    <label className={`dispatch-user-drawer__user${isSelected ? " is-selected" : ""}`}>
      <input
        type="radio"
        name="dispatch-user"
        checked={isSelected}
        onChange={onSelect}
      />
      <span className="dispatch-user-drawer__radio" aria-hidden="true" />
      <div className="dispatch-user-drawer__user-info">
        <div className="dispatch-user-drawer__user-name">
          <strong>{userDisplayName(user)}</strong>
          <span>{user.position || "服务人员"}</span>
        </div>
        <div className="dispatch-user-drawer__user-meta">
          <Icon className="dispatch-user-drawer__user-meta-icon" name="building" size={12} />
          <span>{user.department || "未设置部门"}</span>
        </div>
      </div>
    </label>
  );
}
