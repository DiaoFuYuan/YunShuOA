/**
 * 图片查看器（现场照片 / 收集附件通用）
 *
 * 支持多图切换、缩放（0.5x ~ 3x）、左右旋转、放大后拖动平移、缩略图导航。
 * 样式复用 app/DataReports/css/styles.css 中的 .data-admin-photo-viewer*。
 */
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "../Icon";

export function PhotoPreviewGallery({ urls }: { urls: string[] }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Set<string>>(new Set());
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragStartRef = useRef({ pointerX: 0, pointerY: 0, offsetX: 0, offsetY: 0 });
  const activeUrl = urls[activeIndex] ?? urls[0];
  const activeLabel = `现场照片 ${activeIndex + 1}`;
  const hasMultipleImages = urls.length > 1;

  function markImageFailed(url: string) {
    setFailedUrls((current) => new Set(current).add(url));
  }

  function selectImage(index: number) {
    setActiveIndex(index);
    setScale(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setIsDragging(false);
  }

  function showPrevious() {
    selectImage((activeIndex - 1 + urls.length) % urls.length);
  }

  function showNext() {
    selectImage((activeIndex + 1) % urls.length);
  }

  function changeScale(nextScale: number) {
    const safeScale = Math.min(3, Math.max(0.5, nextScale));
    setScale(safeScale);
    if (safeScale <= 1) {
      setOffset({ x: 0, y: 0 });
    }
  }

  function rotateImage(degrees: number) {
    setRotation((current) => current + degrees);
    setOffset({ x: 0, y: 0 });
  }

  function startDragging(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || scale <= 1) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      offsetX: offset.x,
      offsetY: offset.y,
    };
    setIsDragging(true);
  }

  function dragImage(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isDragging || !stageRef.current || !imageRef.current) return;
    const stageBounds = stageRef.current.getBoundingClientRect();
    const imageBounds = imageRef.current.getBoundingClientRect();
    const maxX = Math.max(0, (imageBounds.width - stageBounds.width) / 2);
    const maxY = Math.max(0, (imageBounds.height - stageBounds.height) / 2);
    const nextX = dragStartRef.current.offsetX + event.clientX - dragStartRef.current.pointerX;
    const nextY = dragStartRef.current.offsetY + event.clientY - dragStartRef.current.pointerY;
    setOffset({
      x: Math.min(maxX, Math.max(-maxX, nextX)),
      y: Math.min(maxY, Math.max(-maxY, nextY)),
    });
  }

  function stopDragging(event: ReactPointerEvent<HTMLDivElement>) {
    if (!isDragging) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setIsDragging(false);
  }

  return (
    <div className="data-admin-photo-viewer">
      <div className="data-admin-photo-viewer__toolbar">
        <div className="data-admin-photo-viewer__status">
          <span className="data-admin-photo-viewer__count">{activeIndex + 1} / {urls.length}</span>
          <span>放大后按住鼠标左键拖动查看</span>
        </div>
        <div className="data-admin-photo-viewer__transform-controls" aria-label="照片缩放和旋转">
            <button
              aria-label="缩小照片"
              disabled={scale <= 0.5}
              onClick={() => changeScale(scale - 0.25)}
              title="缩小"
              type="button"
            >
              <Icon aria-hidden name="zoomOut" size={15} />
            </button>
            <span aria-label={`当前缩放比例 ${Math.round(scale * 100)}%`} className="data-admin-photo-viewer__scale">
              {Math.round(scale * 100)}%
            </span>
            <button
              aria-label="放大照片"
              disabled={scale >= 3}
              onClick={() => changeScale(scale + 0.25)}
              title="放大"
              type="button"
            >
              <Icon aria-hidden name="zoomIn" size={15} />
            </button>
            <span className="data-admin-photo-viewer__action-divider" aria-hidden />
            <button
              aria-label="向左旋转照片"
              onClick={() => rotateImage(-90)}
              title="向左旋转"
              type="button"
            >
              <Icon aria-hidden name="rotateLeft" size={15} />
            </button>
            <button
              aria-label="向右旋转照片"
              onClick={() => rotateImage(90)}
              title="向右旋转"
              type="button"
            >
              <Icon aria-hidden name="rotateRight" size={15} />
            </button>
        </div>
      </div>

      <div className="data-admin-photo-viewer__stage" ref={stageRef}>
        {hasMultipleImages && (
          <button
            aria-label="查看上一张照片"
            className="data-admin-photo-viewer__nav is-previous"
            onClick={showPrevious}
            type="button"
          >
            <Icon aria-hidden name="chevron" size={20} />
          </button>
        )}

        {failedUrls.has(activeUrl) ? (
          <div className="data-admin-preview__image-error" role="status">
            <strong>照片加载失败</strong>
            <span>文件地址不可用或已失效</span>
            <a href={activeUrl} rel="noreferrer" target="_blank">尝试打开原文件</a>
          </div>
        ) : (
          <div
            className={`data-admin-photo-viewer__image-link${scale > 1 ? " is-draggable" : ""}${isDragging ? " is-dragging" : ""}`}
            onPointerCancel={stopDragging}
            onPointerDown={startDragging}
            onPointerMove={dragImage}
            onPointerUp={stopDragging}
          >
            <img
              alt={activeLabel}
              className="data-admin-photo-viewer__image"
              draggable={false}
              onError={() => markImageFailed(activeUrl)}
              ref={imageRef}
              src={activeUrl}
              style={{ transform: `translate(${offset.x}px, ${offset.y}px) rotate(${rotation}deg) scale(${scale})` }}
            />
          </div>
        )}

        {hasMultipleImages && (
          <button
            aria-label="查看下一张照片"
            className="data-admin-photo-viewer__nav is-next"
            onClick={showNext}
            type="button"
          >
            <Icon aria-hidden name="chevron" size={20} />
          </button>
        )}
      </div>

      {hasMultipleImages && (
        <div className="data-admin-photo-viewer__thumbs" aria-label="现场照片缩略图">
          {urls.map((url, index) => (
            <button
              aria-label={`查看现场照片 ${index + 1}`}
              aria-pressed={activeIndex === index}
              className={activeIndex === index ? "is-active" : undefined}
              key={`${url}-${index}`}
              onClick={() => selectImage(index)}
              type="button"
            >
              {failedUrls.has(url) ? (
                <span className="data-admin-photo-viewer__thumb-error">加载失败</span>
              ) : (
                <img alt="" loading="lazy" onError={() => markImageFailed(url)} src={url} />
              )}
              <span>{index + 1}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
