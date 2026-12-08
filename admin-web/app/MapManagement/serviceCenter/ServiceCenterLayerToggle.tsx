import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../../../common/Icon";
import {
  SERVICE_CENTER_BADGE_COLORS,
  confirmServiceCenterDraft,
  filterServiceCenterOptions,
  openServiceCenterDraft,
  toggleServiceCenterDraft,
  type ServiceCenterOption,
} from "./ServiceCenterSelection";

type ServiceCenterLayerToggleProps = {
  options: ServiceCenterOption[];
  selected: Set<string>;
  onConfirm: (selectedNames: Set<string>) => void;
};

export function ServiceCenterLayerToggle({
  options,
  selected,
  onConfirm,
}: ServiceCenterLayerToggleProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(() => new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchKeyword, setSearchKeyword] = useState("");
  const containerRef = useRef<HTMLDivElement>(null);
  const filteredOptions = useMemo(
    () => filterServiceCenterOptions(options, searchKeyword),
    [options, searchKeyword],
  );

  const closeWithoutSaving = useCallback(() => {
    setOpen(false);
    setDraft(openServiceCenterDraft(selected));
    setSearchOpen(false);
    setSearchKeyword("");
  }, [selected]);

  useEffect(() => {
    if (!open) return;
    function onClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        closeWithoutSaving();
      }
    }
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [closeWithoutSaving, open]);

  const handleToggleOpen = useCallback(() => {
    if (open) {
      closeWithoutSaving();
      return;
    }
    setDraft(openServiceCenterDraft(selected));
    setSearchOpen(false);
    setSearchKeyword("");
    setOpen(true);
  }, [closeWithoutSaving, open, selected]);

  const handleToggleSearch = useCallback(() => {
    setSearchOpen((current) => {
      if (current) setSearchKeyword("");
      return !current;
    });
  }, []);

  const handleConfirm = useCallback(() => {
    const validNames = new Set(options.map((option) => option.name));
    const confirmed = new Set(
      [...confirmServiceCenterDraft(draft)].filter((name) => validNames.has(name)),
    );
    onConfirm(confirmed);
    setOpen(false);
    setSearchOpen(false);
    setSearchKeyword("");
  }, [draft, onConfirm, options]);

  return (
    <div className="service-center-toggle" ref={containerRef}>
      <button
        className="service-center-toggle__btn"
        onClick={handleToggleOpen}
        type="button"
        aria-label="服务中心筛选"
        aria-expanded={open}
      >
        <Icon name="pin" size={18} />
        {selected.size > 0 && (
          <span className="service-center-toggle__badge">{selected.size}</span>
        )}
      </button>

      {open && (
        <div className="service-center-toggle__popup">
          <div className="service-center-toggle__arrow" />
          <div className="service-center-toggle__title">
            <span>服务中心筛选 ({options.length} 个)</span>
            <div className="service-center-toggle__title-actions">
              <button
                className={`service-center-toggle__search-btn${searchOpen ? " is-active" : ""}`}
                onClick={handleToggleSearch}
                type="button"
                aria-label={searchOpen ? "收起服务中心搜索" : "搜索服务中心"}
                aria-pressed={searchOpen}
              >
                <Icon name="search" size={14} />
              </button>
              <button
                className="service-center-toggle__close"
                onClick={closeWithoutSaving}
                type="button"
                aria-label="关闭"
              >
                ✕
              </button>
            </div>
          </div>

          {searchOpen && (
            <div className="service-center-toggle__search">
              <Icon name="search" size={14} aria-hidden="true" />
              <input
                autoFocus
                type="search"
                value={searchKeyword}
                onChange={(event) => setSearchKeyword(event.target.value)}
                placeholder="搜索服务中心名称"
                aria-label="搜索服务中心名称"
              />
            </div>
          )}

          <div className="service-center-toggle__list">
            {options.length === 0 && (
              <div className="service-center-toggle__empty">暂无服务中心数据</div>
            )}
            {options.length > 0 && filteredOptions.length === 0 && (
              <div className="service-center-toggle__empty">未找到匹配的服务中心</div>
            )}
            {filteredOptions.map((option) => {
              const checked = draft.has(option.name);
              const color = SERVICE_CENTER_BADGE_COLORS[
                option.colorIndex % SERVICE_CENTER_BADGE_COLORS.length
              ];
              return (
                <label
                  key={option.name}
                  className={`service-center-toggle__row${checked ? " is-checked" : ""}`}
                >
                  <input
                    className="service-center-toggle__checkbox"
                    type="checkbox"
                    checked={checked}
                    onChange={() => setDraft((current) => (
                      toggleServiceCenterDraft(current, option.name)
                    ))}
                    style={{ accentColor: color }}
                  />
                  <span
                    className="service-center-toggle__color"
                    style={{ backgroundColor: color }}
                    aria-hidden="true"
                  />
                  <span
                    className="service-center-toggle__name"
                    title={option.name}
                    style={{ color }}
                  >
                    {option.name}
                  </span>
                  <span className="service-center-toggle__count">
                    {option.markerCount} 点
                  </span>
                </label>
              );
            })}
          </div>

          <div className="service-center-toggle__actions">
            <button
              className="service-center-toggle__action-btn"
              onClick={closeWithoutSaving}
              type="button"
            >
              取消
            </button>
            <button
              className="service-center-toggle__action-btn service-center-toggle__action-btn--primary"
              onClick={handleConfirm}
              type="button"
            >
              确认
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
