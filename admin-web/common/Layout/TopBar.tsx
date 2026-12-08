import { useEffect, useRef, useState } from "react";
import { Button } from "../Button";
import { Icon } from "../Icon";
import { SearchInput } from "../SearchInput";
import { img } from "../../utils/assetPath";
import { getUserGreetingText } from "./userGreeting";

// 顶栏底色为深色 #252b48，使用反白（白色）版 logo 保证辨识度；
// 浅色背景（如登录页）仍使用品牌蓝版本 static/imgs/logo.png
const LOGO = img("logo-white.png");

type Tab = {
  label: string;
  active: boolean;
  onClick?: () => void;
};

type TopBarProps = {
  breadcrumb?: string | null;
  keyword: string;
  onBack?: () => void;
  onChangePassword?: () => void;
  onKeywordChange: (value: string) => void;
  onRefresh: () => void;
  onLogout?: () => void;
  tabs?: Tab[];
  userLoading?: boolean;
  userName?: string | null;
};

export function TopBar({
  breadcrumb,
  keyword,
  onBack,
  onChangePassword,
  onKeywordChange,
  onLogout,
  onRefresh,
  tabs,
  userLoading,
  userName,
}: TopBarProps) {
  const userGreetingText = getUserGreetingText(userName, userLoading);
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const userMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isUserMenuOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (!userMenuRef.current?.contains(event.target as Node)) {
        setIsUserMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [isUserMenuOpen]);

  function handleToggleUserMenu() {
    setIsUserMenuOpen((open) => !open);
  }

  function handleChangePassword() {
    setIsUserMenuOpen(false);
    onChangePassword?.();
  }

  function handleLogout() {
    setIsUserMenuOpen(false);
    onLogout?.();
  }

  return (
    <header className="top-bar">
      <div className="top-bar__brand">
        <img className="brand-logo" src={LOGO} alt="logo" />
        {breadcrumb ? (
          <div className="top-bar__breadcrumb">
            <button className="top-bar__org" onClick={onBack} type="button">
              云枢捷联小程序
            </button>
            <Icon className="top-bar__chevron" name="chevron" size={14} />
            <span className="top-bar__page">{breadcrumb}</span>
          </div>
        ) : (
          <div className="top-bar__brand-text">
            <div className="top-bar__org">云枢捷联小程序</div>
            <div className="top-bar__sub">全息派单系统</div>
          </div>
        )}
      </div>

      {tabs ? (
        <div className="top-bar__tabs" role="tablist">
          {tabs.map((tab) => (
            <button
              aria-selected={tab.active}
              className={tab.active ? "is-active" : ""}
              key={tab.label}
              onClick={tab.onClick}
              role="tab"
              type="button"
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : (
        <SearchInput value={keyword} onChange={onKeywordChange} placeholder="搜索任务、客户、地址" />
      )}

      <div className="top-bar__actions">
        <Button variant="ghost" aria-label="刷新" title="刷新" icon={<Icon name="refresh" />} onClick={onRefresh}>
          刷新
        </Button>
        <Button variant="icon" aria-label="通知" icon={<Icon name="bell" />} />
        <Button variant="primary" aria-label="新建任务" title="新建任务" icon={<Icon name="plus" />}>
          新建任务
        </Button>

        <div className="top-bar__user" aria-label="当前登录用户" ref={userMenuRef}>
          <button
            aria-expanded={isUserMenuOpen}
            aria-haspopup="menu"
            className="top-bar__user-trigger"
            onClick={handleToggleUserMenu}
            type="button"
          >
            <span className="top-bar__user-text">{userGreetingText}</span>
            <span className="top-bar__avatar" aria-hidden="true">
              <Icon name="user" size={16} />
            </span>
          </button>

          <div className="top-bar__user-menu" role="menu" hidden={!isUserMenuOpen}>
            <button
              className="top-bar__menu-item top-bar__menu-item--password"
              onClick={handleChangePassword}
              role="menuitem"
              type="button"
            >
              <Icon name="settings" size={16} />
              <span>修改密码</span>
            </button>
            {onLogout && (
              <button
                className="top-bar__menu-item top-bar__menu-item--danger"
                onClick={handleLogout}
                role="menuitem"
                type="button"
              >
                <Icon name="logOut" size={16} />
                <span>退出登录</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
