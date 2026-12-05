// Writes the dashboard's current (filtered) data to an .xlsx workbook, one sheet per table.
const ExcelJS = require('exceljs');

async function writeWorkbook(file, sheets) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Claude Project Tracker';
  wb.created = new Date();
  for (const { name, columns, rows } of sheets) {
    const ws = wb.addWorksheet(name.slice(0, 31));
    ws.columns = columns.map(c => ({ header: c.header, key: c.key, width: c.width || 16, style: c.numFmt ? { numFmt: c.numFmt } : undefined }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    for (const r of rows) ws.addRow(r);
    if (rows.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  }
  await wb.xlsx.writeFile(file);
}

module.exports = { writeWorkbook };
