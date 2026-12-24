import JSZip from 'jszip';
import { HistoryNode, MEMBER_HISTORY, MemUCIS } from '@covsight/core';

const secondsOf = new WeakMap<HistoryNode, number>();

/**
 * Finds the dates a file holds as Unix seconds. The library's reader keeps only
 * dates that are text, and leaves these out.
 */
export async function readNumericDates(bytes: Uint8Array, db: MemUCIS): Promise<void> {
  const text = await (await JSZip.loadAsync(bytes)).file(MEMBER_HISTORY)?.async('string');
  if (!text?.trimStart().startsWith('[')) {
    return; // the binary form holds dates as text only
  }
  const records = JSON.parse(text) as Array<{ date?: unknown }>;
  if (records.length !== db.numHistoryNodes()) {
    return; // no date is better than that of another test
  }
  records.forEach(({ date }, i) => {
    if (typeof date === 'number') {
      secondsOf.set(db.historyNode(i), date);
    }
  });
}

/** When a test ran, as covsight's HTML report writes it; undefined when the file does not say. */
export function testDate(node: HistoryNode): string | undefined {
  const date = secondsOf.get(node) ?? node.testData?.date;
  return date === undefined || date === '' ? undefined : dateText(date);
}

/**
 * Databases hold Unix seconds, or `YYYYMMDDhhmmss` in a time zone they do not
 * record; anything else is shown as it is. The same rule as `date_text` in covsight.
 */
export function dateText(date: number | string): string {
  if (typeof date === 'number') {
    const when = new Date(Math.floor(date) * 1000);
    const known = when.getUTCFullYear() >= 1 && when.getUTCFullYear() <= 9999; // false for an invalid date too
    return known ? `${plain(when)} UTC` : String(date);
  }
  const parts = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)$/.exec(date);
  if (!parts) {
    return date;
  }
  const [, year, month, day, hour, minute, second] = parts;
  const text = `${year}-${month}-${day} ${hour}:${minute}:${second}`;
  const when = new Date(`${text.replace(' ', 'T')}Z`);
  // There is no 30 February: Date would make it 1 March.
  return !Number.isNaN(when.getTime()) && plain(when) === text ? text : date;
}

function plain(when: Date): string {
  return when.toISOString().slice(0, 19).replace('T', ' ');
}
