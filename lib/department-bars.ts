/**
 * «Distribución por departamento»: only the departments that have tickets, the busiest first. A configured
 * department with none (often a factory default such as «Ventas») is left out instead of showing a zero.
 */
export function departmentBars(
  counts: { department: string; total: number }[] | undefined,
): { department: string; total: number }[] {
  return (counts ?? []).filter(item => item.total > 0).sort((a, b) => b.total - a.total);
}
