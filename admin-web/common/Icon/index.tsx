import {
  BarChart3,
  Bell,
  BriefcaseBusiness,
  Building2,
  ChartNoAxesCombined,
  ChartPie,
  Check,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileDown,
  FileChartColumn,
  FileText,
  Filter,
  Image as ImageIcon,
  LogOut,
  Map,
  MapPinned,
  MapPin,
  MoreHorizontal,
  Maximize2,
  Minimize2,
  Network,
  PanelsTopLeft,
  Pause,
  Pen,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Route,
  Search,
  Settings,
  ShieldCheck,
  TrendingDown,
  Trash2,
  TriangleAlert,
  Truck,
  Upload,
  User,
  UserRoundCheck,
  UserRoundCog,
  UserRoundPlus,
  UserRoundSearch,
  Users,
  UsersRound,
  Video,
  Volume2,
  VolumeX,
  X,
  ZoomIn,
  ZoomOut,
  type LucideIcon
} from "lucide-react";

export type IconName =
  | "bell"
  | "briefcase"
  | "building"
  | "chart"
  | "combinedChart"
  | "chartPie"
  | "check"
  | "chevron"
  | "courier"
  | "download"
  | "filter"
  | "image"
  | "logOut"
  | "map"
  | "mapPinned"
  | "more"
  | "network"
  | "apps"
  | "org"
  | "onsite"
  | "order"
  | "pen"
  | "pin"
  | "plus"
  | "refresh"
  | "rotateLeft"
  | "rotateRight"
  | "report"
  | "route"
  | "search"
  | "settings"
  | "shieldCheck"
  | "template"
  | "trendingDown"
  | "trash"
  | "warningTriangle"
  | "upload"
  | "user"
  | "userCheck"
  | "userSearch"
  | "userSettings"
  | "userHire"
  | "usersRound"
  | "video"
  | "play"
  | "pause"
  | "volume"
  | "volumeOff"
  | "expand"
  | "collapse"
  | "x"
  | "zoomIn"
  | "zoomOut";

const iconMap: Record<IconName, LucideIcon> = {
  bell: Bell,
  briefcase: BriefcaseBusiness,
  building: Building2,
  chart: BarChart3,
  combinedChart: ChartNoAxesCombined,
  chartPie: ChartPie,
  check: Check,
  chevron: ChevronRight,
  courier: Truck,
  download: Download,
  filter: Filter,
  image: ImageIcon,
  logOut: LogOut,
  map: Map,
  mapPinned: MapPinned,
  more: MoreHorizontal,
  network: Network,
  apps: PanelsTopLeft,
  org: Users,
  onsite: ClipboardCheck,
  order: FileText,
  pen: Pen,
  pin: MapPin,
  plus: Plus,
  refresh: RefreshCw,
  rotateLeft: RotateCcw,
  rotateRight: RotateCw,
  report: FileChartColumn,
  route: Route,
  search: Search,
  settings: Settings,
  shieldCheck: ShieldCheck,
  template: FileDown,
  trendingDown: TrendingDown,
  trash: Trash2,
  warningTriangle: TriangleAlert,
  upload: Upload,
  user: User,
  userCheck: UserRoundCheck,
  userSearch: UserRoundSearch,
  userSettings: UserRoundCog,
  userHire: UserRoundPlus,
  usersRound: UsersRound,
  video: Video,
  play: Play,
  pause: Pause,
  volume: Volume2,
  volumeOff: VolumeX,
  expand: Maximize2,
  collapse: Minimize2,
  x: X,
  zoomIn: ZoomIn,
  zoomOut: ZoomOut
};

type IconProps = {
  name: IconName;
  className?: string;
  size?: number;
  "aria-hidden"?: boolean | "true" | "false";
};

export function Icon({ "aria-hidden": ariaHidden, className, name, size = 24 }: IconProps) {
  const Component = iconMap[name];
  return <Component aria-hidden={ariaHidden} className={className} size={size} />;
}
