// Локальное время события оставляем без TZID. В поездке часовой пояс
// устройства может поменяться. В календарь не передаём имя билета или файл.
export function reminderFile(day: string, time: string, lead: number, now: Date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) ||
    ![15,30,60,120].includes(lead)) return null;
  const stamp = new Date(day + "T12:00:00Z");
  if (Number.isNaN(stamp.getTime()) || stamp.toISOString().slice(0,10) !== day) return null;
  const date = day.replaceAll("-","") + "T" + time.replace(":","") + "00";
  const created = now.toISOString().replace(/[-:]/g,"").split(".")[0] + "Z";
  return ["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//TripTrek//Tickets//RU",
    "BEGIN:VEVENT","UID:" + created + "-" + date + "@triptrek","DTSTAMP:" + created,
    "DTSTART:" + date,"DURATION:PT15M","SUMMARY:Билет в TripTrek",
    "BEGIN:VALARM","TRIGGER:-PT" + lead + "M","ACTION:DISPLAY","DESCRIPTION:Проверьте билет",
    "END:VALARM","END:VEVENT","END:VCALENDAR",""].join("\r\n");
}
