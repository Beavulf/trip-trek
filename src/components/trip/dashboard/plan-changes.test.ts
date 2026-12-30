import { describe, it, expect } from "vitest";
import type { Day, Place } from "@/lib/types";
import { changedStops, readSnapshot, snapshot } from "./plan-changes";
const fixture = (patch: Partial<Place> = {}) => [{
  dayNumber: 1, date: "2027-01-03", places: [{
    id:"p", name:"Частная прогулка", address:"Личный адрес", status:"planned", timeOfDay:"morning", ...patch,
  }],
}] as Day[];
describe("Изменения путешествия на этом устройстве", () => {
  const start = snapshot(fixture());
  it("оставляет названия, адреса и записи вне снимка", () => {
    const raw = JSON.stringify(start);
    expect(raw).not.toContain("прогулка");
    expect(raw).not.toContain("адрес");
    expect(readSnapshot(raw)).toEqual(start);
    for(const broken of ["abc","{}","[{}]","[null]"]) expect(readSnapshot(broken)).toBeNull();
  });
  it("не считает посещение, рейтинг и внутренние заметки переносом", () => {
    const next = fixture({status:"visited",rating:5,notes:"фото"});
    expect(changedStops(start,snapshot(next),next)).toEqual([]);
  });
  it("отличает время, адрес, удаление и новое место", () => {
    const next = fixture({timeOfDay:"evening"});
    expect(changedStops(start,snapshot(next),next)[0].label).toContain("Утро → Вечер");
    expect(changedStops(start,snapshot(fixture({address:"парк"})),next)).toHaveLength(1);
    expect(changedStops(start,[],[])[0].day).toBeNull();
    expect(changedStops([],start,fixture())[0].day).toBe(1);
  });
});
