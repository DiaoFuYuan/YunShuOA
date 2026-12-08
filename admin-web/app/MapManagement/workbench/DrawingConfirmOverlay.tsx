type DrawingConfirmOverlayProps = {
  onCancel: () => void;
  onConfirm: () => void;
};

export function DrawingConfirmOverlay({ onCancel, onConfirm }: DrawingConfirmOverlayProps) {
  return (
    <div className="drawing-confirm-overlay">
      <span className="drawing-confirm-overlay__text">是否确定创建此区域任务？</span>
      <div className="drawing-confirm-overlay__actions">
        <button type="button" onClick={onConfirm}>确定</button>
        <button type="button" onClick={onCancel}>取消</button>
      </div>
    </div>
  );
}
