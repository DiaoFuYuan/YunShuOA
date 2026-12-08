import { useEffect, useState } from "react";
import { Icon } from "../../../common/Icon";
import {
  CUSTOM_MARKER_COLORS,
  CUSTOM_MARKER_ICON_OPTIONS,
  DEFAULT_CUSTOM_MARKER_COLOR,
  DEFAULT_CUSTOM_MARKER_ICON,
  DEFAULT_CUSTOM_MARKER_SIZE,
  type CustomMarkerIconOption,
  type CustomMarkerField,
  type CustomMarkerPoint,
} from "./CustomMarkerTypes";

type CustomMarkerModalProps = {
  point: CustomMarkerPoint | null;
  pixel: { x: number; y: number } | null;
  onClose: () => void;
  onSave: (point: CustomMarkerPoint) => void;
};

export function CustomMarkerModal({ point, pixel, onClose, onSave }: CustomMarkerModalProps) {
  const [draft, setDraft] = useState<CustomMarkerPoint | null>(point);
  const [isIconPickerOpen, setIsIconPickerOpen] = useState(false);
  const [iconPickerTab, setIconPickerTab] = useState<"recent" | "base" | "industry">("base");
  const [pendingIconUrl, setPendingIconUrl] = useState(point?.iconUrl || DEFAULT_CUSTOM_MARKER_ICON);
  const [recentIconUrls, setRecentIconUrls] = useState<string[]>([]);

  useEffect(() => {
    setDraft(point);
    setIsIconPickerOpen(false);
    setPendingIconUrl(point?.iconUrl || DEFAULT_CUSTOM_MARKER_ICON);
  }, [point]);

  if (!draft || !point || !pixel) return null;

  function updateDraft<K extends keyof CustomMarkerPoint>(key: K, value: CustomMarkerPoint[K]) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  }

  function addField() {
    setDraft((current) => current
      ? {
        ...current,
        fields: [...current.fields, { id: createLocalId("field"), title: "", content: "" }],
      }
      : current);
  }

  function updateField(id: string, key: keyof CustomMarkerField, value: string) {
    setDraft((current) => current
      ? {
        ...current,
        fields: current.fields.map((field) => field.id === id ? { ...field, [key]: value } : field),
      }
      : current);
  }

  function removeField(id: string) {
    setDraft((current) => current
      ? { ...current, fields: current.fields.filter((field) => field.id !== id) }
      : current);
  }

  function handleSave() {
    const current = draft;
    if (!current) return;
    onSave({
      ...current,
      name: current.name.trim() || formatCoordinateLabel(current.latitude, current.longitude),
      address: current.address.trim() || formatCoordinateLabel(current.latitude, current.longitude),
      fields: current.fields
        .map((field) => ({ ...field, title: field.title.trim(), content: field.content.trim() }))
        .filter((field) => field.title || field.content),
    });
  }

  function openIconPicker() {
    setPendingIconUrl(draft?.iconUrl || DEFAULT_CUSTOM_MARKER_ICON);
    setIsIconPickerOpen(true);
  }

  function confirmIconPicker() {
    const selectedUrl = pendingIconUrl || DEFAULT_CUSTOM_MARKER_ICON;
    updateDraft("iconUrl", selectedUrl);
    setRecentIconUrls((current) => [selectedUrl, ...current.filter((url) => url !== selectedUrl)].slice(0, 8));
    setIsIconPickerOpen(false);
  }

  function togglePendingIcon(url: string) {
    setPendingIconUrl((current) => current === url ? DEFAULT_CUSTOM_MARKER_ICON : url);
  }

  function getTabOptions(): Array<{ id: "recent" | "base" | "industry"; label: string }> {
    return [
      { id: "recent", label: "最近使用" },
      { id: "base", label: "基础图标" },
      { id: "industry", label: "行业图标" },
    ];
  }

  function getVisibleIconOptions(): CustomMarkerIconOption[] {
    if (iconPickerTab === "recent") {
      return recentIconUrls
        .map((url) => CUSTOM_MARKER_ICON_OPTIONS.find((option) => option.url === url))
        .filter((option): option is CustomMarkerIconOption => Boolean(option));
    }
    return CUSTOM_MARKER_ICON_OPTIONS.filter((option) => option.group === iconPickerTab);
  }

  return (
    <>
      <div
        className="custom-marker-popover"
        style={{ left: pixel.x, top: pixel.y }}
        role="dialog"
        aria-label="编辑地点信息"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="custom-marker-popover__header">
          <h2>编辑地点信息</h2>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <Icon name="x" size={18} />
          </button>
        </div>

        <div className="custom-marker-popover__body">
          <label className="custom-marker-popover__row">
            <span>名称</span>
            <input value={draft.name} onChange={(event) => updateDraft("name", event.target.value)} />
          </label>

          <label className="custom-marker-popover__row">
            <span>地址</span>
            <input value={draft.address} onChange={(event) => updateDraft("address", event.target.value)} />
            <Icon name="chevron" size={15} />
          </label>

          <div className="custom-marker-popover__row">
            <span>颜色</span>
            <div className="custom-marker-popover__swatches">
              {CUSTOM_MARKER_COLORS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className={draft.color === color ? "is-selected" : ""}
                  style={{ backgroundColor: color }}
                  aria-label={`选择颜色 ${color}`}
                  onClick={() => updateDraft("color", color)}
                />
              ))}
            </div>
            <Icon name="chevron" size={15} />
          </div>

          <button type="button" className="custom-marker-popover__row custom-marker-popover__row-button" onClick={openIconPicker}>
            <span>图标</span>
            <span className="custom-marker-popover__icon-preview">
              <img src={draft.iconUrl || DEFAULT_CUSTOM_MARKER_ICON} alt="" />
            </span>
            <Icon name="chevron" size={15} />
          </button>

          <label className="custom-marker-popover__row">
            <span>文件夹</span>
            <input
              value={draft.folder}
              placeholder="选择文件夹"
              onChange={(event) => updateDraft("folder", event.target.value)}
            />
            <Icon name="chevron" size={15} />
          </label>

          <div className="custom-marker-popover__photo-row">
            <span>照片</span>
            <button type="button" aria-label="添加照片" onClick={() => updateDraft("photoUrl", draft.photoUrl)}>
              <Icon name="plus" size={20} />
            </button>
          </div>

          <label className="custom-marker-popover__toggle-row">
            <span>在图面显示上传的照片</span>
            <input
              type="checkbox"
              checked={draft.showPhotoOnMap}
              onChange={(event) => updateDraft("showPhotoOnMap", event.target.checked)}
            />
          </label>

          <div className="custom-marker-popover__coords">
            <span>GCJ-02 坐标</span>
            <strong>{formatCoordinateLabel(draft.latitude, draft.longitude)}</strong>
          </div>

          <section className="custom-marker-popover__business">
            <div>
              <h3>业务信息</h3>
              <button type="button" onClick={addField}>添加自定义字段</button>
            </div>
            {draft.fields.map((field) => (
              <div className="custom-marker-popover__field" key={field.id}>
                <input
                  value={field.title}
                  placeholder="字段名"
                  onChange={(event) => updateField(field.id, "title", event.target.value)}
                />
                <input
                  value={field.content}
                  placeholder="字段内容"
                  onChange={(event) => updateField(field.id, "content", event.target.value)}
                />
                <button type="button" aria-label="删除字段" onClick={() => removeField(field.id)}>
                  <Icon name="x" size={16} />
                </button>
              </div>
            ))}
          </section>
        </div>

        <div className="custom-marker-popover__footer">
          <button type="button" onClick={onClose}>取 消</button>
          <button type="button" onClick={handleSave}>保 存</button>
        </div>
      </div>

      {isIconPickerOpen && (
        <aside className="custom-marker-icon-picker" role="dialog" aria-label="选择图标" onClick={(event) => event.stopPropagation()}>
          <div className="custom-marker-icon-picker__header">
            <button type="button" aria-label="关闭" onClick={() => setIsIconPickerOpen(false)}>
              <Icon name="x" size={22} />
            </button>
            <h2>选择图标</h2>
          </div>

          <div className="custom-marker-icon-picker__preview">
            <img src={pendingIconUrl || DEFAULT_CUSTOM_MARKER_ICON} alt="" />
            <span>效果预览</span>
          </div>

          <section className="custom-marker-icon-picker__section">
            <h3>外轮廓</h3>
            <div className="custom-marker-icon-picker__outline-list">
              {CUSTOM_MARKER_ICON_OPTIONS.filter((option) => option.group === "base").map((option) => (
                <button
                  key={option.id}
                  type="button"
                  className={pendingIconUrl === option.url ? "is-selected" : ""}
                  aria-label={`选择${option.label}`}
                  onClick={() => togglePendingIcon(option.url)}
                >
                  <img src={option.url} alt="" />
                </button>
              ))}
            </div>
          </section>

          <section className="custom-marker-icon-picker__section custom-marker-icon-picker__fill">
            <h3>填充物</h3>
            <div className="custom-marker-icon-picker__tabs" role="tablist" aria-label="图标分类">
              {getTabOptions().map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={iconPickerTab === tab.id}
                  className={iconPickerTab === tab.id ? "is-active" : ""}
                  onClick={() => setIconPickerTab(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="custom-marker-icon-picker__grid">
              {getVisibleIconOptions().length > 0 ? (
                getVisibleIconOptions().map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    className={pendingIconUrl === option.url ? "is-selected" : ""}
                    aria-label={`选择${option.label}`}
                    onClick={() => togglePendingIcon(option.url)}
                  >
                    <img src={option.url} alt="" />
                    <span>{option.label}</span>
                  </button>
                ))
              ) : (
                <div className="custom-marker-icon-picker__empty">
                  <Icon name="more" size={26} />
                  <span>暂无最近使用的图标</span>
                </div>
              )}
            </div>
          </section>

          <div className="custom-marker-icon-picker__footer">
            <span>再次点击可取消勾选</span>
            <button type="button" onClick={() => setIsIconPickerOpen(false)}>取 消</button>
            <button type="button" onClick={confirmIconPicker}>确 认</button>
          </div>
        </aside>
      )}
    </>
  );
}

export function createCustomMarkerPoint(lat: number, lng: number): CustomMarkerPoint {
  const coordinateLabel = formatCoordinateLabel(lat, lng);
  return {
    id: createLocalId("custom-marker"),
    latitude: roundCoordinate(lat),
    longitude: roundCoordinate(lng),
    name: coordinateLabel,
    address: coordinateLabel,
    color: DEFAULT_CUSTOM_MARKER_COLOR,
    iconUrl: DEFAULT_CUSTOM_MARKER_ICON,
    folder: "",
    showPhotoOnMap: false,
    photoUrl: "",
    fields: [],
    markerSize: DEFAULT_CUSTOM_MARKER_SIZE,
  };
}

function createLocalId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatCoordinateLabel(lat: number, lng: number): string {
  return `${roundCoordinate(lat)}, ${roundCoordinate(lng)}`;
}

function roundCoordinate(value: number): number {
  return Number(value.toFixed(6));
}
