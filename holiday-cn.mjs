// 中国大陆法定节假日/调休数据（2024-2027），来源：https://github.com/lanceliao/china-holiday-calender
// 数据随国务院安排更新；超出范围的年份按周一至周五判断。
export const CN_CALENDAR = {
  2024: {
    "holidays": [
      [
        "2024-01-01",
        "2024-01-01"
      ],
      [
        "2024-02-10",
        "2024-02-17"
      ],
      [
        "2024-04-04",
        "2024-04-06"
      ],
      [
        "2024-05-01",
        "2024-05-05"
      ],
      [
        "2024-06-10",
        "2024-06-10"
      ],
      [
        "2024-09-15",
        "2024-09-17"
      ],
      [
        "2024-10-01",
        "2024-10-07"
      ]
    ],
    "workdays": [
      "2024-02-04",
      "2024-02-18",
      "2024-04-07",
      "2024-04-28",
      "2024-05-11",
      "2024-09-14",
      "2024-09-29",
      "2024-10-12"
    ]
  },
  2025: {
    "holidays": [
      [
        "2025-01-01",
        "2025-01-01"
      ],
      [
        "2025-01-28",
        "2025-02-04"
      ],
      [
        "2025-04-04",
        "2025-04-06"
      ],
      [
        "2025-05-01",
        "2025-05-05"
      ],
      [
        "2025-05-31",
        "2025-06-02"
      ],
      [
        "2025-10-01",
        "2025-10-08"
      ]
    ],
    "workdays": [
      "2025-01-26",
      "2025-02-08",
      "2025-04-27",
      "2025-09-28",
      "2025-10-11"
    ]
  },
  2026: {
    "holidays": [
      [
        "2026-01-01",
        "2026-01-03"
      ],
      [
        "2026-02-15",
        "2026-02-23"
      ],
      [
        "2026-04-04",
        "2026-04-06"
      ],
      [
        "2026-05-01",
        "2026-05-05"
      ],
      [
        "2026-06-19",
        "2026-06-21"
      ],
      [
        "2026-09-25",
        "2026-09-27"
      ],
      [
        "2026-10-01",
        "2026-10-07"
      ]
    ],
    "workdays": [
      "2026-01-04",
      "2026-02-14",
      "2026-02-28",
      "2026-05-09",
      "2026-09-20",
      "2026-10-10"
    ]
  },
  2027: {
    "holidays": [
      [
        "2027-01-01",
        "2027-01-03"
      ],
      [
        "2027-02-05",
        "2027-02-13"
      ],
      [
        "2027-04-03",
        "2027-04-05"
      ],
      [
        "2027-05-01",
        "2027-05-05"
      ],
      [
        "2027-06-09",
        "2027-06-09"
      ],
      [
        "2027-09-15",
        "2027-09-15"
      ],
      [
        "2027-10-01",
        "2027-10-07"
      ]
    ],
    "workdays": [
      "2027-01-31",
      "2027-02-14",
      "2027-05-08",
      "2027-09-26",
      "2027-10-09"
    ]
  }
};

const DAY = 86400000;
function toUTC(s) { return Date.UTC(+s.slice(0,4), +s.slice(5,7)-1, +s.slice(8,10)); }
export function addDays(s, n) { return new Date(toUTC(s) + n*DAY).toISOString().slice(0,10); }
export function weekdayOf(s) { const d = new Date(s + 'T00:00:00Z').getUTCDay(); return d === 0 ? 7 : d; }
export function todayCN(now = new Date()) { return new Date(now.getTime() + 8*3600*1000).toISOString().slice(0,10); }
export function minutesCN(now = new Date()) { const d = new Date(now.getTime() + 8*3600*1000); return d.getUTCHours()*60 + d.getUTCMinutes(); }
export function isCnWorkday(dateStr) {
  const y = dateStr.slice(0,4);
  const cal = CN_CALENDAR[y];
  if (!cal) { const w = weekdayOf(dateStr); return w >= 1 && w <= 5; }
  if (cal.workdays.includes(dateStr)) return true;
  for (const [a,b] of cal.holidays) if (a <= dateStr && dateStr <= b) return false;
  const w = weekdayOf(dateStr);
  return w >= 1 && w <= 5;
}
export function isCnFreeday(dateStr) { return !isCnWorkday(dateStr); }
// 某组在指定日期是否实际执行：先看周几，再看云端 filter。
export function runsOnDate(group, dateStr) {
  const w = weekdayOf(dateStr);
  if (!(group.days || []).includes(w)) return false;
  const f = group.holidayFilter || '';
  if (f === 'cn_workday') return isCnWorkday(dateStr);
  if (f === 'cn_freeday') return isCnFreeday(dateStr);
  return true;
}
// 从 now 起找最近一次实际执行；返回 { date, dayOffset, wake, label, holidayFilter, weekday } 或 null。
export function nextWake(groups, now = new Date()) {
  const today = todayCN(now);
  const nowMin = minutesCN(now);
  for (let off = 0; off <= 370; off++) {
    const date = addDays(today, off);
    let best = null;
    for (const g of groups || []) {
      if (!runsOnDate(g, date)) continue;
      const [h,m] = String(g.wake || '').split(':').map(Number);
      if (!Number.isFinite(h) || !Number.isFinite(m)) continue;
      const mins = h*60 + m;
      if (off === 0 && mins <= nowMin) continue;
      if (!best || mins < best.mins) best = { mins, g };
    }
    if (best) {
      return {
        date, dayOffset: off, weekday: weekdayOf(date), wake: String(best.g.wake),
        label: best.g.label, holidayFilter: best.g.holidayFilter || ''
      };
    }
  }
  return null;
}
