const pad = value => String(value).padStart(2, '0')

function nowDateTime() {
  const date = new Date()
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function formatSize(bytes) {
  const size = Number(bytes) || 0
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(0)} KB`
  return `${(size / 1024 / 1024).toFixed(1)} MB`
}

function extensionOf(name) {
  const matched = /\.([a-zA-Z0-9]+)$/.exec(name || '')
  return matched ? matched[1].toUpperCase().slice(0, 4) : 'FILE'
}

function baseName(path) {
  const clean = String(path || '').split('?')[0]
  return clean.slice(clean.lastIndexOf('/') + 1)
}

module.exports = {
  pad,
  nowDateTime,
  formatSize,
  extensionOf,
  baseName
}
