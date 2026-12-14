import assert from 'node:assert/strict'
import { test } from 'node:test'
import ExcelJS from 'exceljs'
import { buildSourceWiseInactiveRiderRows, SOURCE_INACTIVE_RIDER_COLUMNS } from '../src/lib/sourceWiseInactiveRiders.js'
import { buildSourceWiseWorkbook } from '../src/lib/sourceWiseExcelExport.js'

test('fixed-window inactive checks include work across clients', () => {
  const raw = [{ Source: 'Alpha', City: 'Delhi', Client: 'Zomato', 'Rider ID': 'A1', Date: '2026-06-05', 'Total Order': 1 }]
  const activity = [
    { worker_code: 'A1', client: 'Zomato', date_record: '2026-06-05', delivered: 1 },
    { worker_code: 'A1', client: 'Amazon', date_record: '2026-06-26', delivered: 1 },
  ]
  assert.equal(buildSourceWiseInactiveRiderRows(raw, activity, [], { windowEnd: '2026-06-28' }).length, 0)
  const [inactive] = buildSourceWiseInactiveRiderRows(raw, activity, [], {
    useLatestClientData: true, clientWindows: [{ Client: 'Zomato', 'Active window end': '2026-06-28' }],
  })
  assert.equal(inactive['Inactive Date'], '2026-06-09')
  assert.equal(inactive['Working Start Date'], '2026-06-05')
})

test('inactive details retain rider IDs, complete client work history, totals and empty-sheet headers', async () => {
  const raw = [
    { Date: '2026-06-05', 'Total Order': 10, Earning: 100, 'MF Amount': 5 },
    { Date: '2026-06-06', 'Total Order': 5, Earning: 50, 'MF Amount': 2.5 },
  ].map((row) => ({ Source: 'Beta', City: 'Bengaluru', Client: 'Zomato', 'Rider ID': '0001',
    'EV91 ID': '000091', 'Rider Name': 'Test Rider', Phone: '09876543210', 'EV / Non-EV': 'EV', ...row }))
  raw.push({ ...raw[0], 'Rider ID': 'ZERO', 'Total Order': 0 })
  const activity = raw.map((row) => ({ worker_code: row['Rider ID'], client: row.Client, date_record: row.Date, delivered: row['Total Order'] }))
  const history = [
    { worker_code: '0001', client: 'Zomato', date_record: '2026-05-01', delivered: 1 },
    { worker_code: '0001', client: 'Amazon', date_record: '2026-04-01', delivered: 1 },
    { worker_code: '0001', client: 'Zomato', date_record: '2026-08-01', delivered: 1 },
  ]
  const options = { useLatestClientData: true, clientWindows: [{ Client: 'Zomato', 'Active window end': '2026-06-28' }] }
  const rows = buildSourceWiseInactiveRiderRows(raw, activity, history, options)
  assert.equal(rows.length, 1)
  const [rider] = rows
  assert.equal(rider['Working Start Date'], '2026-05-01')
  assert.equal(rider['Last Working Date'], '2026-06-06')
  assert.equal(rider['Inactive Date'], '2026-06-10')
  assert.equal(rider['Days Without Orders'], 21)
  assert.equal(rider['Activity Checked Through'], '2026-06-27')
  assert.equal(rider['Total Order'], 15)
  assert.equal(rider.Earning, 150)
  assert.equal(rider['MF Amount'], 7.5)
  const workbook = buildSourceWiseWorkbook([
    { name: 'Inactive Rider List', rows, headers: SOURCE_INACTIVE_RIDER_COLUMNS },
    { name: 'Empty Inactive List', rows: [], headers: SOURCE_INACTIVE_RIDER_COLUMNS },
  ])
  const reopened = new ExcelJS.Workbook()
  await reopened.xlsx.load(await workbook.xlsx.writeBuffer())
  const sheet = reopened.getWorksheet('Inactive Rider List')
  const value = (header) => sheet.getRow(2).getCell(SOURCE_INACTIVE_RIDER_COLUMNS.indexOf(header) + 1).value
  assert.equal(value('EV91 ID'), '000091')
  assert.equal(value('Rider ID'), '0001')
  assert.equal(value('Phone'), '09876543210')
  assert.equal(value('Rider Name'), 'Test Rider')
  assert.equal(value('Source'), 'Beta')
  assert.deepEqual(reopened.getWorksheet('Empty Inactive List').getRow(1).values.slice(1), SOURCE_INACTIVE_RIDER_COLUMNS)
  assert.deepEqual(buildSourceWiseInactiveRiderRows(raw, activity, [...history,
    { worker_code: '0001', client: 'Zomato', date_record: '2026-06-24', delivered: 1 },
  ], options), [], 'historical work on the first day of the window prevents inactive classification')
  assert.deepEqual(buildSourceWiseInactiveRiderRows(raw, activity, history, {
    useLatestClientData: true, clientWindows: [],
  }), [], 'missing client coverage cannot classify a rider as inactive')
})
