/**
 * A CSV that opens cleanly in Excel set to Chilean Spanish: a UTF-8 byte-order mark so accents survive, «;» between
 * columns (the comma is the decimal separator there) and CRLF line ends. Every cell is quoted, inner quotes are
 * doubled, and a cell that starts like a formula gets a leading apostrophe so a spreadsheet never runs it.
 */
export const SPREADSHEET_CSV_SEPARATOR = ';';

export function spreadsheetCsvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/^[=+@\-\t\r]/, "'$&").replaceAll('"', '""')}"`;
}

export function spreadsheetCsv(rows: (string | number | null | undefined)[][]): string {
  return '﻿' + rows.map(row => row.map(spreadsheetCsvCell).join(SPREADSHEET_CSV_SEPARATOR)).join('\r\n');
}
