import { useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "../../../common/Icon";
import type { HomeWorkbenchTool } from "../core/MapWorkbenchModel";
import type { PlaceSuggestion } from "../../Api/AmapApi";

type FloatingToolbarProps = {
  keyword: string;
  onKeywordChange: (value: string) => void;
  tools: HomeWorkbenchTool[];
  onToolClick?: (tool: HomeWorkbenchTool) => void;
  activeTool?: string | null;
  /** 搜索建议列表 */
  suggestions?: PlaceSuggestion[];
  /** 是否正在搜索 */
  isSearching?: boolean;
  /** 选中某个建议 */
  onSelectSuggestion?: (suggestion: PlaceSuggestion) => void;
};

export function FloatingToolbar({
  keyword,
  onKeywordChange,
  tools,
  onToolClick,
  activeTool,
  suggestions,
  isSearching,
  onSelectSuggestion,
}: FloatingToolbarProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isFocused, setIsFocused] = useState(false);

  const showDropdown =
    isFocused && keyword.trim().length > 0 && (isSearching || (suggestions && suggestions.length > 0));

  function handleSelect(suggestion: PlaceSuggestion) {
    onSelectSuggestion?.(suggestion);
    setIsFocused(false);
    inputRef.current?.blur();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      setIsFocused(false);
      inputRef.current?.blur();
    }
  }

  return (
    <div className="map-floating-toolbar">
      <label className="map-floating-toolbar__search">
        <Icon name="search" />
        <input
          ref={inputRef}
          placeholder="搜索想标记的地点"
          value={keyword}
          onChange={(e) => onKeywordChange(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => {
            // 延迟隐藏，让 click 事件先触发
            setTimeout(() => setIsFocused(false), 150);
          }}
          onKeyDown={handleKeyDown}
        />
        {isSearching && <span className="map-floating-toolbar__search-spinner" />}
      </label>

      {showDropdown && suggestions && suggestions.length > 0 && (
        <ul className="map-floating-toolbar__suggestions">
          {suggestions.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onMouseDown={(e) => {
                  // 阻止 onBlur 先触发
                  e.preventDefault();
                  handleSelect(item);
                }}
              >
                <span className="map-floating-toolbar__suggestion-title">{item.title}</span>
                <span className="map-floating-toolbar__suggestion-address">{item.address}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {showDropdown && isSearching && (
        <div className="map-floating-toolbar__suggestions map-floating-toolbar__suggestions--loading">
          <span>搜索中...</span>
        </div>
      )}

      <div className="map-floating-toolbar__tools">
        {tools.map((tool) => {
          const isActive = activeTool === tool.label;
          return (
            <button
              key={tool.label}
              type="button"
              className={isActive ? "is-active" : ""}
              onClick={() => onToolClick?.(tool)}
            >
              {tool.isNew && !isActive ? <i>new</i> : null}
              <Icon name={isActive && tool.label === "绘制线" ? "x" : tool.icon} />
              <span>{isActive && tool.label === "绘制线" ? "取消" : tool.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
