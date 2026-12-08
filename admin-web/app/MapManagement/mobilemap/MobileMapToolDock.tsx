import { ClipboardList, MapPin, UserPlus, Share2, Route } from 'lucide-react';
import { useRef, useState } from 'react';
import { openWorkordersInMiniProgram } from './MobileMapWechat';
import { MobileMapNotice } from './MobileMapNotice';

type Props = {
  refreshing: boolean;
  onPlan(): void;
};

export function MobileMapToolDock({ refreshing, onPlan }: Props) {
  const busy = useRef(false);
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState('');
  const openWorkorders = async () => {
    if (busy.current) return;
    busy.current = true; setOpening(true);
    try { await openWorkordersInMiniProgram(); }
    catch (error) { setError(error instanceof Error ? error.message : '无法打开工单页，请重试'); }
    finally { busy.current = false; setOpening(false); }
  };
  return <>
  {error && <MobileMapNotice message={error} onClose={() => setError('')} />}
  <nav className="mobile-task-map__tool-dock" aria-label="地图工具">
    <button type="button" onClick={onPlan} disabled={refreshing}>
      <span className="mobile-task-map__tool-icon mobile-task-map__tool-icon--teal"><Route size={20} aria-hidden="true" /></span>
      <span>路径规划</span>
    </button>
    <button type="button" onClick={() => void openWorkorders()} disabled={opening} aria-busy={opening}>
      <span className="mobile-task-map__tool-icon mobile-task-map__tool-icon--blue"><ClipboardList size={20} aria-hidden="true" /></span>
      <span>我的工单</span>
    </button>
    <button type="button" disabled title="标记位置尚未接入" aria-label="标记位置，尚未接入">
      <span className="mobile-task-map__tool-icon mobile-task-map__tool-icon--blue"><MapPin size={20} aria-hidden="true" /></span>
      <span>标记位置</span>
    </button>
    <button type="button" disabled title="拓客添加尚未接入" aria-label="拓客添加，尚未接入">
      <span className="mobile-task-map__tool-icon mobile-task-map__tool-icon--blue"><UserPlus size={20} aria-hidden="true" /></span>
      <span>拓客添加</span>
    </button>
    <button type="button" disabled title="位置共享尚未接入" aria-label="位置共享，尚未接入">
      <span className="mobile-task-map__tool-icon mobile-task-map__tool-icon--teal"><Share2 size={20} aria-hidden="true" /></span>
      <span>位置共享</span>
    </button>
  </nav></>;
}
