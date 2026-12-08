/**
 * 非场景化工单 — 空壳面板
 * TODO: 接入数据源后替换为正式表格和表单
 */

type NonScenarioPanelProps = {
  keyword: string;
  onNoticeChange: (notice: string) => void;
  onResetReady: (reset: () => void) => void;
};

export function NonScenarioPanel({ keyword: _keyword, onNoticeChange: _onNoticeChange, onResetReady: _onResetReady }: NonScenarioPanelProps) {
  return (
    <section className="data-report-page">
      <div className="data-admin-surface">
        <div className="data-admin-table-card">
          <div className="data-admin-state" style={{ minHeight: 300, fontSize: 14, color: "#94a3b8" }}>
            非场景化工单 — 功能开发中，敬请期待
          </div>
        </div>
      </div>
    </section>
  );
}
