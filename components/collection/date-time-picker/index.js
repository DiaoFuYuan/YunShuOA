const pad = value => String(value).padStart(2, '0')

const range = (start, end) =>
  Array.from({ length: end - start + 1 }, (_, index) => start + index)

const daysInMonth = (year, month) => new Date(year, month, 0).getDate()

Component({
  properties: {
    visible: {
      type: Boolean,
      value: false,
      observer: 'onVisibleChange'
    },
    value: { type: String, value: '' }
  },

  data: {
    years: [],
    months: [],
    days: [],
    hours: [],
    minutes: [],
    indexes: [0, 0, 0, 0, 0]
  },

  methods: {
    onVisibleChange(visible) {
      if (visible) {
        this.build()
      }
    },

    build() {
      const now = new Date()
      let year = now.getFullYear()
      let month = now.getMonth() + 1
      let day = now.getDate()
      let hour = now.getHours()
      let minute = now.getMinutes()

      const matched = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(this.data.value || '')
      if (matched) {
        year = Number(matched[1])
        month = Number(matched[2])
        day = Number(matched[3])
        hour = Number(matched[4])
        minute = Number(matched[5])
      }

      const startYear = Math.min(now.getFullYear() - 5, year)
      const years = range(startYear, now.getFullYear())
      const months = range(1, 12)
      const days = range(1, daysInMonth(year, month))
      const hours = range(0, 23)
      const minutes = range(0, 59)

      this.setData({
        years,
        months,
        days,
        hours,
        minutes,
        indexes: [
          Math.max(years.indexOf(year), 0),
          Math.max(months.indexOf(month), 0),
          Math.max(days.indexOf(day), 0),
          hour,
          minute
        ]
      })
    },

    onChange(e) {
      const [yearIndex, monthIndex, dayIndex, hourIndex, minuteIndex] = e.detail.value
      const year = this.data.years[yearIndex]
      const month = this.data.months[monthIndex]
      const total = daysInMonth(year, month)

      let days = this.data.days
      let nextDayIndex = dayIndex
      if (days.length !== total) {
        days = range(1, total)
        nextDayIndex = Math.min(dayIndex, total - 1)
      }

      this.setData({
        days,
        indexes: [yearIndex, monthIndex, nextDayIndex, hourIndex, minuteIndex]
      })
    },

    onConfirm() {
      const [yearIndex, monthIndex, dayIndex, hourIndex, minuteIndex] = this.data.indexes
      const value =
        `${this.data.years[yearIndex]}-${pad(this.data.months[monthIndex])}-${pad(this.data.days[dayIndex])}` +
        ` ${pad(this.data.hours[hourIndex])}:${pad(this.data.minutes[minuteIndex])}`
      this.triggerEvent('confirm', { value })
    },

    onCancel() {
      this.triggerEvent('cancel')
    },

    noop() {}
  }
})
