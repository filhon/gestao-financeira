const BR = "America/Sao_Paulo";
const clock = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BR,
  hour: "numeric",
  minute: "2-digit",
  hourCycle: "h23",
});
const day = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BR,
  day: "numeric",
  month: "long",
});

/** "10h" ou "10h12", sempre no horário de Brasília. */
export function timeLabel(date: Date) {
  const [hour, minute] = clock.format(date).split(":");
  return `${Number(hour)}h${minute === "00" ? "" : minute}`;
}

/** "14 de maio, às 10h" */
export const deadlineLabel = (date: Date) =>
  `${day.format(date).replace(/^1 /, "1º ")}, às ${timeLabel(date)}`;
