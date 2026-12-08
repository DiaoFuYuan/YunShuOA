const ICON_ALIASES = Object.freeze({
  "add-circle": "plus-circle",
  browse: "eye",
  "browse-off": "eye-slash",
  call: "phone",
  calendar: "calendar-days",
  chat: "chat-bubble-left-right",
  close: "x-mark",
  desktop: "computer-desktop",
  edit: "pencil-square",
  ellipsis: "ellipsis-horizontal",
  "error-circle": "exclamation-circle",
  "file-paste": "document",
  "help-circle": "question-mark-circle",
  "help-circle-filled": "question-mark-circle",
  "info-circle": "information-circle",
  "info-circle-filled": "exclamation-circle",
  "lock-on": "lock-closed",
  location: "map-pin",
  logout: "arrow-right-start-on-rectangle",
  mail: "envelope",
  "mode-light": "sun",
  "notification-filled": "bell",
  poweroff: "power",
  setting: "cog-6-tooth",
  share: "share",
  task: "clipboard-document-list",
  "task-checked": "clipboard-document-check",
  time: "clock",
  usergroup: "user-group",
  "user-circle-filled": "user-circle",
  "cloud-filled": "cloud",
  "chart-bar-filled": "chart-bar",
});

const COLOR_ALIASES = Object.freeze({
  "": "64748b",
  black: "111827",
  currentcolor: "64748b",
  "var(--primary)": "2563eb",
  white: "ffffff",
  "rgba(15,23,42,0.35)": "0f172a-35",
  "rgba(255,255,255,0.95)": "ffffff-95",
});

function normalizeIconName(name) {
  const normalized = String(name || "question-mark-circle").trim();
  return ICON_ALIASES[normalized] || normalized;
}

function normalizeColorKey(color) {
  const normalized = String(color || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  if (COLOR_ALIASES[normalized]) return COLOR_ALIASES[normalized];

  const shortHex = normalized.match(/^#([0-9a-f]{3})$/i);
  if (shortHex) {
    return shortHex[1]
      .split("")
      .map((part) => `${part}${part}`)
      .join("");
  }

  const hex = normalized.match(/^#([0-9a-f]{6})$/i);
  return hex ? hex[1] : "64748b";
}

function buildIconPath(name, color) {
  const iconName = normalizeIconName(name);
  const colorKey = normalizeColorKey(color);
  return `/static/heroicons/24/outline/${iconName}-${colorKey}.svg`;
}

Component({
  properties: {
    name: {
      type: String,
      value: "question-mark-circle",
    },
    size: {
      type: String,
      value: "32rpx",
    },
    color: {
      type: String,
      value: "#64748b",
    },
    ariaHidden: {
      type: Boolean,
      value: true,
    },
  },
  data: {
    src: "",
  },
  observers: {
    "name, color": function onIconChange(name, color) {
      this.setData({ src: buildIconPath(name, color) });
    },
  },
  lifetimes: {
    attached() {
      this.setData({
        src: buildIconPath(this.data.name, this.data.color),
      });
    },
  },
});
