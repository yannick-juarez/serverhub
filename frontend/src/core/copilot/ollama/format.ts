/** Human-readable size in decimal units (as Ollama and its library show them).
 */
export const formatBytes = (bytes: number): string => {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1000)));
  return `${(bytes / 1000 ** index).toFixed(index >= 3 ? 1 : 0)} ${units[index]}`;
};
