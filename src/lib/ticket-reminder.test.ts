import {it, expect} from "vitest";
import {reminderFile} from "./ticket-reminder";
const now = new Date("2026-12-30T23:59:37.100Z");
it("оставляет полуночный билет на дне поездки, время создания в UTC",()=>{
  const text = reminderFile("2028-02-29","00:05",30,now);
  expect(text).toContain("DTSTART:20280229T000500\r\n");
  expect(text).toContain("DTSTAMP:20261230T235937Z");
  expect(text).toContain("TRIGGER:-PT30M");
});
it("исключает несуществующие дату, час и произвольный текст",()=>{
  expect(reminderFile("2027-02-29","15:00",30,now)).toBeNull();
  expect(reminderFile("2027-03-01","24:00",30,now)).toBeNull();
  expect(reminderFile("2027-03-01","15:00\nACTION",30,now)).toBeNull();
});
