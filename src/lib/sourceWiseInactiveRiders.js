import { addDays, differenceInCalendarDays, format, parseISO, startOfDay, subDays } from 'date-fns'
import { normalizeSummaryClient } from './clientSummaryClients.js'

/** Four calendar days immediately before the activity window end. */
export function sourceActiveWindowDateKeys(endDateKey) {
  const endDate = startOfDay(parseISO(endDateKey))
  if (Number.isNaN(endDate.getTime())) return []
  return [1, 2, 3, 4].map((n) => format(subDays(endDate, n), 'yyyy-MM-dd')).sort()
}

export const SOURCE_INACTIVE_RIDER_COLUMNS = [
  'Source', 'City', 'Client', 'Rider ID', 'EV91 ID', 'Rider Name', 'Phone',
  'EV / Non-EV', 'Working Start Date', 'Last Working Date', 'Inactive Date',
  'Days Without Orders', 'Activity Checked Through', 'Active window end', 'Active window dates',
  'Total Order', 'Earning', 'MF Amount', 'Inactive Rule',
]

/** One row per rider/client in the exported cohort, checked at the end of its activity window.
 * Inactive Date is the fourth consecutive day without orders after the last working day.
 * Historical rows establish first/last work only; they never expand the selected report cohort.
 */
export function buildSourceWiseInactiveRiderRows(rawRows = [], activityRows = [], historyRows = [], {
  windowEnd = '', clientWindows = [], useLatestClientData = false,
} = {}) {
  const windows = new Map(clientWindows.map((row) => [normalizeSummaryClient(row.Client), row['Active window end']]))
  const selectedClients = new Set(activityRows.map((row) => normalizeSummaryClient(row.client)))
  const identity = (worker, client) => JSON.stringify([String(worker || '').trim().toUpperCase(), normalizeSummaryClient(client)])
  const workDates = new Map()
  const allClientWorkDates = new Map()
  for (const row of [...activityRows, ...historyRows]) {
    const worker = String(row.worker_code || '').trim().toUpperCase()
    const date = String(row.date_record || '').slice(0, 10)
    if (!worker || !date || !(Number(row.delivered) > 0) || !selectedClients.has(normalizeSummaryClient(row.client))) continue
    const key = identity(worker, row.client)
    if (!workDates.has(key)) workDates.set(key, new Set())
    workDates.get(key).add(date)
    if (!allClientWorkDates.has(worker)) allClientWorkDates.set(worker, new Set())
    allClientWorkDates.get(worker).add(date)
  }
  const cohort = new Map()
  for (const row of rawRows) {
    if (!row['Rider ID'] || !(row['Total Order'] > 0)) continue
    const key = identity(row['Rider ID'], row.Client)
    const previous = cohort.get(key)
    if (!previous) cohort.set(key, { ...row })
    else {
      for (const column of ['Total Order', 'Earning', 'MF Amount']) previous[column] += row[column] || 0
      if (row.Date > previous.Date) {
        previous.Date = row.Date
        previous['EV / Non-EV'] = row['EV / Non-EV']
      }
    }
  }
  const result = []
  for (const [key, rider] of cohort) {
    const end = useLatestClientData ? windows.get(rider.Client) : windowEnd
    if (!end) continue
    const dates = sourceActiveWindowDateKeys(end)
    if (!dates.length) continue
    const checkedThrough = dates.at(-1)
    const working = [...(workDates.get(key) || [])].filter((date) => date <= checkedThrough).sort()
    const activity = useLatestClientData ? workDates.get(key) : allClientWorkDates.get(rider['Rider ID'])
    if (!working.length || dates.some((date) => activity?.has(date))) continue
    const last = working.at(-1)
    result.push({
      ...Object.fromEntries(SOURCE_INACTIVE_RIDER_COLUMNS.map((column) => [column, rider[column] ?? ''])),
      'Working Start Date': working[0],
      'Last Working Date': last,
      'Inactive Date': format(addDays(parseISO(last), 4), 'yyyy-MM-dd'),
      'Days Without Orders': differenceInCalendarDays(parseISO(checkedThrough), parseISO(last)),
      'Activity Checked Through': checkedThrough,
      'Active window end': end,
      'Active window dates': dates.join(', '),
      'Inactive Rule': '4 consecutive days without orders; inactive date = last working date + 4 days',
    })
  }
  return result.sort((a, b) => a.City.localeCompare(b.City) || a.Source.localeCompare(b.Source)
    || a.Client.localeCompare(b.Client) || a['Rider ID'].localeCompare(b['Rider ID']))
}
