import { OwnerDesk } from "@/components/owners/owner-desk";
import { getOwner, getOwners } from "@/lib/data";

export const metadata = { title: "Owner Research" };

export default async function Page() {
  const owners = await getOwners();
  const profile = owners[0] ? await getOwner(owners[0].id) : null;
  return <OwnerDesk owners={owners} profile={profile} />;
}
