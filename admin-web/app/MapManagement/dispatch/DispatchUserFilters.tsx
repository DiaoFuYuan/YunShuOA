type DispatchUserFiltersProps = {
  centerOptions: string[];
  countyOptions: string[];
  deptOptions: string[];
  hierarchyLoading: boolean;
  selectedCenter: string;
  selectedCounty: string;
  selectedDept: string;
  onCenterChange: (name: string) => void;
  onCountyChange: (name: string) => void;
  onDeptChange: (name: string) => void;
};

export function DispatchUserFilters({
  centerOptions,
  countyOptions,
  deptOptions,
  hierarchyLoading,
  selectedCenter,
  selectedCounty,
  selectedDept,
  onCenterChange,
  onCountyChange,
  onDeptChange,
}: DispatchUserFiltersProps) {
  const dropdownsReady = !hierarchyLoading;

  return (
    <div className="dispatch-user-drawer__filters">
      <label className="dispatch-user-drawer__filter">
        <span>区县分公司</span>
        <select value={selectedCounty} onChange={(event) => onCountyChange(event.target.value)} disabled={!dropdownsReady}>
          <option value="">{hierarchyLoading ? "加载中..." : "全部"}</option>
          {countyOptions.map((name) => (
            <option key={name} value={name}>{formatDepartmentOptionLabel(name)}</option>
          ))}
        </select>
      </label>
      <label className="dispatch-user-drawer__filter">
        <span>部门</span>
        <select value={selectedDept} onChange={(event) => onDeptChange(event.target.value)} disabled={!selectedCounty || hierarchyLoading}>
          <option value="">全部</option>
          {deptOptions.map((name) => (
            <option key={name} value={name}>{formatDepartmentOptionLabel(name)}</option>
          ))}
        </select>
      </label>
      <label className="dispatch-user-drawer__filter">
        <span>服务中心</span>
        <select value={selectedCenter} onChange={(event) => onCenterChange(event.target.value)} disabled={!selectedDept || hierarchyLoading}>
          <option value="">全部</option>
          {centerOptions.map((name) => (
            <option key={name} value={name}>{formatDepartmentOptionLabel(name)}</option>
          ))}
        </select>
      </label>
    </div>
  );
}

function formatDepartmentOptionLabel(path: string): string {
  const levels = path.split("/").map((level) => level.trim()).filter(Boolean);
  return levels[levels.length - 1] || path;
}
