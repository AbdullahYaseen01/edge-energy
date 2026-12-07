import { OwnerDesk } from "@/components/owners/owner-desk";
import { getOwner, getOwners } from "@/lib/data";
import { notFound } from "next/navigation";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const profile = await getOwner(id);
  return { title: profile?.owner.name ?? "Owner" };
}

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [owners, profile] = await Promise.all([getOwners(), getOwner(id)]);
  if (!profile) notFound();
  return <OwnerDesk owners={owners} profile={profile} />;
}
