/**
 * 表格行操作列：省略号下拉菜单（含二级菜单）
 *
 * 视觉与「数据报表（触客蓄水 / 弃降管理）」完全一致，样式来自
 * app/DataReports/css/styles.css 中的 `.data-admin-action-*`。
 *
 * 关键布局约束（勿改）：
 *   1. 根节点是 Fragment，不渲染任何带定位的包裹元素；
 *   2. `.data-admin-action-menu` 的定位基准是所在
 *      `<td class="data-admin-table__action-cell">`（position: relative）；
 *   3. 二级菜单 `.data-admin-approval-menu` 必须是 `.data-admin-action-menu`
 *      的直接子元素，依赖 `top: 39px; right: calc(100% + 6px)` 相对主菜单
 *      向左弹出。中间若插入 position: relative 的层，定位就会跑偏。
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { Icon } from "../Icon";

export type ActionMenuItem = {
  key: string;
  label: string;
  /** 成功色（如「通过」） */
  success?: boolean;
  /** 危险色（如「拒绝」「删除」） */
  danger?: boolean;
  /** 主色（蓝色，如「历史驳回原因」） */
  primary?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  /** 存在时渲染为二级菜单，点击本项展开 */
  children?: ActionMenuItem[];
  onSelect?: () => void;
};

export type ActionMenuProps = {
  items: ActionMenuItem[];
  /** 触发器无障碍名称 / tooltip */
  label?: string;
  /** 整体禁用（如该行正在提交） */
  disabled?: boolean;
  /** 受控：主菜单是否展开；不传则由组件内部管理 */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 受控：当前展开的二级菜单项 key；不传则由组件内部管理 */
  openChildKey?: string | null;
  onOpenChildChange?: (key: string | null) => void;
};

export function ActionMenu({
  items,
  label = "更多操作",
  disabled = false,
  open,
  onOpenChange,
  openChildKey,
  onOpenChildChange,
}: ActionMenuProps) {
  const [innerOpen, setInnerOpen] = useState(false);
  const [innerChildKey, setInnerChildKey] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const menuOpen = open ?? innerOpen;
  const childKey = openChildKey !== undefined ? openChildKey : innerChildKey;

  function changeChildKey(next: string | null) {
    if (openChildKey === undefined) setInnerChildKey(next);
    onOpenChildChange?.(next);
  }

  function changeOpen(next: boolean) {
    if (open === undefined) setInnerOpen(next);
    if (!next) changeChildKey(null);
    onOpenChange?.(next);
  }

  // 点击外部 / ESC 关闭（受控与非受控模式均生效）
  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      changeOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") changeOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuOpen, open]);

  if (items.length === 0) return null;

  return (
    <>
      <button
        aria-expanded={menuOpen}
        aria-label={label}
        className="data-admin-action-trigger"
        disabled={disabled}
        onClick={() => changeOpen(!menuOpen)}
        ref={triggerRef}
        title={label}
        type="button"
      >
        <Icon name="more" size={16} />
      </button>
      {menuOpen && (
        <div className="data-admin-action-menu" ref={menuRef} role="menu">
          {items.map((item) => {
            const children = item.children ?? [];
            const childExpanded = childKey === item.key;

            if (children.length > 0) {
              return (
                <Fragment key={item.key}>
                  <button
                    aria-expanded={childExpanded}
                    aria-haspopup="menu"
                    className={`data-admin-action-item${
                      item.danger ? " is-danger" : ""
                    }${item.success ? " is-success" : ""}${
                      item.primary ? " is-primary" : ""
                    }`}
                    disabled={disabled || item.disabled}
                    onClick={() => changeChildKey(childExpanded ? null : item.key)}
                    role="menuitem"
                    title={item.disabled ? item.disabledReason : undefined}
                    type="button"
                  >
                    {item.label}
                  </button>
                  {childExpanded && (
                    <div
                      aria-label={`${item.label}操作`}
                      className="data-admin-approval-menu"
                      role="menu"
                    >
                      {children.map((child) => (
                        <button
                          className={`data-admin-action-item${
                            child.danger ? " is-danger" : ""
                          }${child.success ? " is-success" : ""}${
                            child.primary ? " is-primary" : ""
                          }`}
                          disabled={disabled || child.disabled}
                          key={child.key}
                          onClick={() => {
                            changeOpen(false);
                            child.onSelect?.();
                          }}
                          role="menuitem"
                          title={child.disabled ? child.disabledReason : undefined}
                          type="button"
                        >
                          {child.label}
                        </button>
                      ))}
                    </div>
                  )}
                </Fragment>
              );
            }

            return (
              <button
                className={`data-admin-action-item${
                  item.danger ? " is-danger" : ""
                }${item.success ? " is-success" : ""}${
                  item.primary ? " is-primary" : ""
                }`}
                disabled={disabled || item.disabled}
                key={item.key}
                onClick={() => {
                  changeOpen(false);
                  item.onSelect?.();
                }}
                role="menuitem"
                title={item.disabled ? item.disabledReason : undefined}
                type="button"
              >
                {item.label}
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
