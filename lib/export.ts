export function csvText(rows: (string | number)[][]) {
  return rows.map(row => row.map(cell => {
    const value = typeof cell === "number" ? String(cell) : /^[=+@\-\t\r]/.test(cell) ? `'${cell}` : cell;
    return `"${value.replaceAll('"', '""')}"`;
  }).join(",")).join("\r\n");
}
export function downloadText(text: string, filename: string, type = "text/plain;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = filename; document.body.appendChild(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
