const months = ["", "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function formatReadingDate(value: string | undefined) {
  if (!value) return "";
  const [, month, day] = value.split("-").map(Number);
  return day + " de " + months[month];
}

export function lessonEyebrow(number: number, endDate: string | undefined) {
  if (!endDate) return "Lección " + number;
  const end = new Date(endDate + "T00:00:00Z");
  end.setUTCDate(end.getUTCDate() + 1);
  return "Lección " + number + ", para el " + end.getUTCDate() + " de " + months[end.getUTCMonth() + 1];
}
