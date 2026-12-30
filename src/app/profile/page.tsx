import { ProfilePage } from "@/components/trip/profile";
import { AndroidDownload } from "@/components/android-download";

export default function Page() {
  return <ProfilePage android={<AndroidDownload placement="profile" />} />;
}
