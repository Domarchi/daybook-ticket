/** Spanish count words: «1 persona», «3 personas», «0 personas». */
export function pluralWord(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}
export function countOf(count: number, one: string, many: string): string {
  return `${count} ${pluralWord(count, one, many)}`;
}
